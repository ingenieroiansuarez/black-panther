import {
  ACTOR,
  ITEM,
  createSignedInApi,
  listSignInMethods,
  signInWithDemoAccount,
  whoAmI,
  type ApiChange,
} from "@bp/api-client";
import { demoDatabase, startApi } from "../testing";

const { base } = await startApi(await demoDatabase(), { eventPollMs: 20 });
const origin = base.replace(/\/v1$/, "");

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};

/** The customer apps' sign-in path (M6.6b), end to end against the API. */
describe("a customer app signed in to the API", () => {
  it("signs in with the demo account it is offered, hears its own changes live, and signs out", async () => {
    const [dev] = await listSignInMethods(origin);
    const account = dev!.accounts.find((a) => a.role === "CUSTOMER")!;
    expect(account.userId).toBe(ACTOR.customerA);
    const grant = await signInWithDemoAccount(origin, account.userId);
    expect((await whoAmI(origin, grant.token)).user.id).toBe(ACTOR.customerA);

    let signedOut = 0;
    const api = createSignedInApi({
      baseUrl: origin,
      token: grant.token,
      me: grant.me,
      onSignedOut: () => signedOut++,
    });
    const seen: ApiChange[] = [];
    const stop = api.subscribe(ACTOR.customerA, (c) => seen.push(c));
    await until(() => seen.some((c) => c.kind === "hello"));
    const cart = await api.addToCart(ITEM.sparkling, 1);
    expect(cart.lines.some((l) => l.itemId === ITEM.sparkling)).toBe(true);
    // The cart is private and publishes nothing; a support ticket is a record others act on.
    const ticket = await api.openTicket({ orderId: null, message: "Where is my order?" });
    await until(() => seen.some((c) => c.kind === "change" && c.aggregateId === ticket.id));

    await api.signOut();
    stop();
    expect(signedOut).toBe(1);
    await expect(whoAmI(origin, grant.token)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(api.getCart()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("returns to sign-in when the session ends elsewhere", async () => {
    const grant = await signInWithDemoAccount(origin, ACTOR.customerA);
    let signedOut = 0;
    const api = createSignedInApi({
      baseUrl: origin,
      token: grant.token,
      me: grant.me,
      onSignedOut: () => signedOut++,
    });
    await fetch(`${base}/auth/session`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${grant.token}` },
    });
    await expect(api.getCart()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(signedOut).toBe(1);
  });
});
