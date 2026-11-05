import { ACTOR, ACTORS } from "./seed";
import type { MockApi } from "./types";
import type { Role } from "@bp/contracts";

export interface SimStep {
  actorName: string;
  /** Event-style label of what the other actor did, e.g. "order.accepted". */
  action: string;
}

/**
 * Plays the next step of the *other* demo actors so one portal can walk through the whole
 * storyboard (FLOW-005). Each step goes through that actor's own authorized OpsApi, so the
 * same rules apply as if a person in another app had pressed the button. Roles in `skipRoles`
 * are left to the person using this portal.
 */
export async function stepOtherActors(api: MockApi, skipRoles: readonly Role[]): Promise<SimStep | null> {
  const as = (id: string) => api.ops(id);
  const name = (id: string) => ACTORS.find((a) => a.id === id)?.name ?? id;
  const partnerFor = (orgId: string) =>
    ACTORS.find((a) => a.role === "PARTNER_STAFF" && a.organizationId === orgId);
  const proFor = (orgId: string) =>
    ACTORS.find((a) => a.role === "PROFESSIONAL" && a.organizationId === orgId);
  const allows = (role: Role) => !skipRoles.includes(role);

  const admin = as(ACTOR.orgAdmin);
  const orders = await admin.listOrders();
  const bookings = await admin.listBookings();
  const deliveries = await admin.listDeliveries();

  if (allows("PARTNER_STAFF")) {
    for (const o of orders) {
      const p = partnerFor(o.providerId);
      if (!p) continue;
      const ops = as(p.id);
      if (o.state === "CREATED")
        return (await ops.acceptOrder(o.id, o.version), { actorName: name(p.id), action: "order.accepted" });
      if (o.state === "ACCEPTED")
        return (
          await ops.startPreparing(o.id, o.version),
          { actorName: name(p.id), action: "order.preparing" }
        );
      if (o.state === "PREPARING")
        return (await ops.markReady(o.id, o.version), { actorName: name(p.id), action: "order.ready" });
    }
  }

  if (allows("PROFESSIONAL")) {
    for (const b of bookings) {
      const p = proFor(b.providerId);
      if (!p) continue;
      const ops = as(p.id);
      if (b.state === "PENDING_ACCEPTANCE") {
        try {
          await ops.acceptBooking(b.id, b.version);
          return { actorName: name(p.id), action: "booking.confirmed" };
        } catch {
          await ops.declineBooking(b.id, "Calendar conflict (simulated)", b.version);
          return { actorName: name(p.id), action: "booking.declined" };
        }
      }
      if (b.state === "CONFIRMED")
        return (
          await ops.checkInBooking(b.id, b.version),
          { actorName: name(p.id), action: "booking.checked_in" }
        );
      if (b.state === "CHECKED_IN")
        return (
          await ops.startBooking(b.id, b.version),
          { actorName: name(p.id), action: "booking.in_progress" }
        );
      if (b.state === "IN_PROGRESS")
        return (
          await ops.completeBooking(b.id, b.version),
          { actorName: name(p.id), action: "booking.completed" }
        );
    }
  }

  for (const d of deliveries) {
    const offer = d.assignments.at(-1)?.status === "OFFERED" ? d.assignments.at(-1) : undefined;
    if (d.state === "UNASSIGNED" && !offer && allows("DISPATCHER")) {
      const drivers = await as(ACTOR.dispatcher).listDrivers();
      const free = drivers.find((x) => x.online && !x.activeDeliveryId);
      if (!free) continue;
      await as(ACTOR.dispatcher).offerDelivery(d.id, free.actor.id, d.version);
      return { actorName: name(ACTOR.dispatcher), action: "delivery.offered" };
    }
    if (!allows("DRIVER")) continue;
    if (d.state === "UNASSIGNED" && offer) {
      await as(offer.driverId).acceptOffer(d.id, d.version);
      return { actorName: name(offer.driverId), action: "delivery.assigned" };
    }
    if (!d.driverId) continue;
    const drv = as(d.driverId);
    const who = name(d.driverId);
    switch (d.state) {
      case "ASSIGNED":
        return (await drv.arriveAtPickup(d.id, d.version), { actorName: who, action: "delivery.at_pickup" });
      case "AT_PICKUP":
        return (
          await drv.confirmPickup(d.id, "Sealed, count matches (simulated)", d.version),
          { actorName: who, action: "delivery.picked_up" }
        );
      case "PICKED_UP":
        return (await drv.departPickup(d.id, d.version), { actorName: who, action: "delivery.in_transit" });
      case "IN_TRANSIT":
        return (
          await drv.arriveAtDropoff(d.id, d.version),
          { actorName: who, action: "delivery.at_dropoff" }
        );
      case "AT_DROPOFF":
        return (
          await drv.completeDelivery(d.id, "SIM_PASSED", "Handed to recipient (simulated)", d.version),
          { actorName: who, action: "delivery.delivered" }
        );
      case "DELIVERY_FAILED":
        return (await drv.startReturn(d.id, d.version), { actorName: who, action: "delivery.returning" });
      case "RETURNING":
        return (await drv.confirmReturned(d.id, d.version), { actorName: who, action: "delivery.returned" });
      default:
        break;
    }
  }
  return null;
}
