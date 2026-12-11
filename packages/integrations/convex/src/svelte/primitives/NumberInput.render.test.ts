// @vitest-environment jsdom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import NumberInput from "./NumberInput.svelte";

let target: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  target?.remove();
});

describe("<NumberInput> (Svelte)", () => {
  it("shows the clamped value when the typed one is out of range", () => {
    target = document.createElement("div");
    document.body.append(target);
    const onValueChange = vi.fn();
    component = mount(NumberInput, {
      target,
      props: { value: 1, min: 1, max: 10, onValueChange },
    });
    flushSync();
    const input = target.querySelector("input")!;
    input.value = "0";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(input.value).toBe("1");
    expect(onValueChange).toHaveBeenLastCalledWith(1);
    input.value = "42";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(input.value).toBe("10");
    expect(onValueChange).toHaveBeenLastCalledWith(10);
  });
});
