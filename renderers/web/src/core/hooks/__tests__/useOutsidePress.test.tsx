// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filePortalOrigin } from "../../lib/portalOrigin";
import { useOutsidePress } from "../useOutsidePress";

const el = (parent: Element = document.body, attr?: string): HTMLElement => {
  const node = document.createElement("div");
  if (attr) node.setAttribute(attr, "");
  parent.appendChild(node);
  return node;
};
const press = (target: Element) => target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
const watch = (open: boolean, parts: HTMLElement[]) => {
  const onPress = vi.fn();
  const view = renderHook(({ o }) => useOutsidePress(o, parts.map((p) => ({ current: p })), onPress), { initialProps: { o: open } });
  return { onPress, view };
};

afterEach(() => { document.body.innerHTML = ""; });

describe("useOutsidePress", () => {
  it("closes an open overlay on a press outside its trigger and panel", () => {
    const trigger = el(), panel = el(), elsewhere = el();
    const { onPress } = watch(true, [trigger, panel]);
    press(elsewhere);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("control: a press on the trigger or inside the panel keeps it open", () => {
    const trigger = el(), panel = el(), row = el(panel);
    const { onPress } = watch(true, [trigger, panel]);
    press(trigger);
    press(row);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("a press in a menu portaled from the panel is inside the overlay", () => {
    const trigger = el(), panel = el(), portal = el(), item = el(portal);
    filePortalOrigin(portal, () => panel);
    const { onPress } = watch(true, [trigger, panel]);
    press(item);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("an overlay inside an embedded app ignores presses on the page around it", () => {
    const frame = el(document.body, "data-guest-frame"), trigger = el(frame), around = el();
    const { onPress } = watch(true, [trigger]);
    press(around);
    expect(onPress).not.toHaveBeenCalled();
    press(el(frame));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("control: a closed overlay hears nothing, and stops hearing once it closes", () => {
    const trigger = el(), elsewhere = el();
    const { onPress, view } = watch(false, [trigger]);
    press(elsewhere);
    view.rerender({ o: true });
    press(elsewhere);
    view.rerender({ o: false });
    press(elsewhere);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
