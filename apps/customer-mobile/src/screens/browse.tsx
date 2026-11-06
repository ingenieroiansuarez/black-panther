import type { CatalogItem, ItemKind } from "@bp/contracts";
import { greetingKey } from "@bp/i18n";
import { Button, LoadingSkeleton, ProductCard, StatusBadge } from "@bp/ui-mobile";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useApp, useAsync } from "../state";
import { ErrorState, H1, H2, Notice, P, Row, Screen, s, usePriceLabel, useProviders } from "../ui";

function useAddToCart() {
  const { api, t, setCart, showToast, errorText } = useApp();
  const inFlight = useRef(false);
  return async (item: CatalogItem, quantity = 1) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setCart(await api.addToCart(item.id, quantity));
      showToast(t("catalog.addedToCart", { title: item.title }));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      inFlight.current = false;
    }
  };
}

function ItemList({ kinds, limit, testID }: { kinds: ItemKind[]; limit?: number; testID?: string }) {
  const { api, t, errorText, navigate } = useApp();
  const priceLabel = usePriceLabel();
  const providerName = useProviders();
  const add = useAddToCart();
  const { data, error, loading, reload } = useAsync(() => api.listCatalog(kinds), [api, kinds.join()]);
  if (loading && !data) return <LoadingSkeleton label={t("common.loading")} lines={4} />;
  if (error) return <ErrorState message={errorText(error)} onRetry={reload} />;
  return (
    <View style={{ gap: 12 }} testID={testID}>
      {(data ?? []).slice(0, limit).map((item) => (
        <View key={item.id} style={{ gap: 4 }}>
          <ProductCard
            testID={`product-${item.id}`}
            title={item.title}
            providerLabel={t("catalog.provider", { provider: providerName(item.providerId) })}
            priceLabel={priceLabel(item)}
            kindLabel={t(`catalog.kind.${item.kind}`)}
            actionLabel={t("catalog.addToCart")}
            actionAccessibilityLabel={t("catalog.addToCartLabel", { title: item.title })}
            onAction={() => void add(item)}
            unavailable={item.available === 0}
            unavailableLabel={t("catalog.outOfStock")}
          />
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`${t("catalog.viewDetails")}: ${item.title}`}
            onPress={() => navigate({ name: "item", id: item.id })}
          >
            <Text style={s.link}>{t("catalog.viewDetails")}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

export function HomeScreen() {
  const { t, navigate, reset } = useApp();
  const entries = [
    { key: "delivery", go: () => reset({ name: "catalog", kind: "delivery" }) },
    { key: "services", go: () => navigate({ name: "catalog", kind: "services" }) },
    { key: "events", go: () => reset({ name: "events" }) },
    { key: "ai", go: () => navigate({ name: "ai" }) },
  ] as const;
  return (
    <Screen testID="home">
      <Notice>{t(greetingKey(new Date().getHours()))}</Notice>
      <H1>{t("home.heroTitle")}</H1>
      <P>{t("home.heroBody")}</P>
      {entries.map((e) => (
        <Pressable
          key={e.key}
          accessibilityRole="button"
          onPress={e.go}
          style={s.card}
          testID={`entry-${e.key}`}
        >
          <Text style={s.cardTitle}>{t(`home.entry.${e.key}.title`)}</Text>
          <Notice>{t(`home.entry.${e.key}.body`)}</Notice>
        </Pressable>
      ))}
      <H2>{t("home.featured")}</H2>
      <ItemList kinds={["PRODUCT"]} limit={3} />
    </Screen>
  );
}

export function CatalogScreen({ kind }: { kind: "delivery" | "services" }) {
  const { t, replace } = useApp();
  return (
    <Screen testID={`catalog-${kind}`}>
      <H1>{t(kind === "delivery" ? "nav.delivery" : "nav.services")}</H1>
      <Row>
        <Button
          variant={kind === "delivery" ? "primary" : "secondary"}
          label={t("nav.delivery")}
          onPress={() => replace({ name: "catalog", kind: "delivery" })}
        />
        <Button
          variant={kind === "services" ? "primary" : "secondary"}
          label={t("nav.services")}
          onPress={() => replace({ name: "catalog", kind: "services" })}
        />
      </Row>
      <P>{t(kind === "delivery" ? "delivery.body" : "services.body")}</P>
      <ItemList kinds={kind === "delivery" ? ["PRODUCT"] : ["SERVICE", "RENTAL"]} />
    </Screen>
  );
}

export function ItemScreen({ id }: { id: string }) {
  const { api, t, errorText } = useApp();
  const priceLabel = usePriceLabel();
  const providerName = useProviders();
  const add = useAddToCart();
  const item = useAsync(() => api.getItem(id), [api, id]);
  const [qty, setQty] = useState(1);
  if (item.loading && !item.data) return <LoadingSkeleton label={t("common.loading")} lines={5} />;
  if (item.error || !item.data) return <ErrorState message={errorText(item.error)} onRetry={item.reload} />;
  const it = item.data;
  const max = Math.min(99, it.available ?? 99);
  return (
    <Screen testID="item-detail">
      <StatusBadge tone="brand" label={t(`catalog.kind.${it.kind}`)} />
      <H1>{it.title}</H1>
      <Notice>{t("catalog.provider", { provider: providerName(it.providerId) })}</Notice>
      <P>{it.description}</P>
      <Text style={s.strong}>{priceLabel(it)}</Text>
      {it.available === 0 ? (
        <StatusBadge tone="warning" label={t("catalog.outOfStock")} />
      ) : (
        <>
          <StatusBadge
            tone="success"
            label={
              it.available === null
                ? t("catalog.availableBySlot")
                : t("catalog.available", { count: it.available })
            }
          />
          <Row>
            <Button
              variant="secondary"
              label="−"
              accessibilityLabel={t("cart.decrease", { title: it.title })}
              disabled={qty <= 1}
              onPress={() => setQty(qty - 1)}
            />
            <Text style={s.p} accessibilityLiveRegion="polite" testID="detail-qty">
              {qty}
            </Text>
            <Button
              variant="secondary"
              label="+"
              accessibilityLabel={t("cart.increase", { title: it.title })}
              disabled={qty >= max}
              onPress={() => setQty(qty + 1)}
            />
          </Row>
          <Button
            label={t("catalog.addToCart")}
            accessibilityLabel={t("catalog.addToCartLabel", { title: it.title })}
            onPress={() => void add(it, qty)}
            testID="detail-add"
          />
        </>
      )}
    </Screen>
  );
}
