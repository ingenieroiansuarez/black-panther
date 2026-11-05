import axe from "axe-core";

/** Runs axe-core against a rendered container and returns violation ids. */
export async function axeViolations(container: Element): Promise<string[]> {
  const result = await axe.run(container, {
    // Color contrast cannot be computed in jsdom; it is covered by design-token tests.
    rules: { "color-contrast": { enabled: false } },
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(", ")}`);
}
