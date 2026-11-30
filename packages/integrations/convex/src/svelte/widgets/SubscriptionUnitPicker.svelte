<!--
  @component
  Quantity controls of a unit-based plan.

  On a card that checks out, it sets the quantity the checkout buys. On the
  card the customer has, it opens the change-units flow, and the cancel button
  waits while it is open. Renders nothing on other cards.
-->
<script lang="ts">
  import NumberInput from "../primitives/NumberInput.svelte";
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    /** Wrapper CSS class. */
    class?: string;
    /** Class for the row containing the label and numeric input/value. */
    rowClass?: string;
    /** Class for the unit label. */
    labelClass?: string;
    /** Class for the edit action row. */
    actionsClass?: string;
    /** Class for secondary actions such as Change or Cancel. */
    secondaryClass?: string;
    /** Class for the primary update action. */
    primaryClass?: string;
    /** Class passed to the internal numeric input. */
    numberInputClass?: string;
    /** Unit label override. */
    label?: string;
    /** Change button label override. */
    changeLabel?: string;
    /** Update button label override. */
    updateLabel?: string;
    /** Cancel button label override. */
    cancelLabel?: string;
    /**
     * On the card the customer has, also show the subscribed quantity: above
     * the change button, or alone when unit changes are unavailable.
     */
    detailed?: boolean;
  }

  let {
    class: className = undefined,
    rowClass: rowClassName = undefined,
    labelClass: labelClassName = undefined,
    actionsClass: actionsClassName = undefined,
    secondaryClass: secondaryClassName = undefined,
    primaryClass: primaryClassName = undefined,
    numberInputClass: numberInputClassName = undefined,
    label = undefined,
    changeLabel = undefined,
    updateLabel = undefined,
    cancelLabel = undefined,
    detailed = false,
  }: Props = $props();

  const ctx = getSubscriptionItemContext();
  const classes = planCardClasses.unitPicker;
  let draftUnits = $state(1);

  const outerClass = $derived(partClass(ctx.unstyled, classes.root, className ?? ctx.classes.unitPicker?.root));
  const rowClass = $derived(partClass(ctx.unstyled, classes.row, rowClassName ?? ctx.classes.unitPicker?.row));
  const labelClass = $derived(partClass(ctx.unstyled, classes.label, labelClassName ?? ctx.classes.unitPicker?.label));
  const actionsClass = $derived(partClass(ctx.unstyled, classes.actions, actionsClassName ?? ctx.classes.unitPicker?.actions));
  const secondaryClass = $derived(
    partClass(ctx.unstyled, classes.secondary, secondaryClassName ?? ctx.classes.unitPicker?.secondary),
  );
  const primaryClass = $derived(partClass(ctx.unstyled, classes.primary, primaryClassName ?? ctx.classes.unitPicker?.primary));
  const currentUnits = $derived(ctx.subscribedUnits ?? ctx.checkoutUnits);
  const unitsChanged = $derived(
    ctx.subscribedUnits != null && draftUnits !== ctx.subscribedUnits,
  );
  const resolvedLabel = $derived(label ?? ctx.labels.subscription.units);
</script>

{#if ctx.card.showUnitCheckoutControls}
  <div class={outerClass}>
    <div class={rowClass}>
      <span class={labelClass}>{resolvedLabel}</span>
      <NumberInput
        value={ctx.checkoutUnits}
        min={1}
        compact
        disabled={ctx.disableUnits}
        unstyled={ctx.unstyled}
        className={numberInputClassName ?? ctx.classes.unitPicker?.numberInput}
        decreaseLabel={ctx.labels.accessibility.decreaseValue}
        increaseLabel={ctx.labels.accessibility.increaseValue}
        onValueChange={ctx.setCheckoutUnits}
      />
    </div>
  </div>
{:else if ctx.card.showUnitChange && ctx.onUpdateUnits}
  <div class={outerClass}>
    {#if ctx.editingUnits}
      <div class={rowClass}>
        <span class={labelClass}>{resolvedLabel}</span>
        <NumberInput
          value={draftUnits}
          min={1}
          compact
          disabled={ctx.disableUnits}
          unstyled={ctx.unstyled}
          className={numberInputClassName ?? ctx.classes.unitPicker?.numberInput}
          decreaseLabel={ctx.labels.accessibility.decreaseValue}
          increaseLabel={ctx.labels.accessibility.increaseValue}
          onValueChange={(next) => {
            if (next > 0) draftUnits = next;
          }}
        />
      </div>
      <div class={actionsClass}>
        <button
          type="button"
          class={secondaryClass}
          onclick={() => ctx.setEditingUnits(false)}
        >
          {cancelLabel ?? ctx.labels.common.cancel}
        </button>
        <button
          type="button"
          class={primaryClass}
          disabled={ctx.disableUnits || !unitsChanged}
          onclick={() => ctx.onUpdateUnits?.(draftUnits)}
        >
          {updateLabel ?? ctx.labels.subscription.update}
        </button>
      </div>
    {:else}
      {#if detailed}
        <div class={rowClass}>
          <span class={labelClass}>{resolvedLabel}</span>
          <span>{currentUnits}</span>
        </div>
      {/if}
      <button
        type="button"
        class={secondaryClass}
        disabled={ctx.disableUnits}
        onclick={() => {
          draftUnits = currentUnits;
          ctx.setEditingUnits(true);
        }}
      >
        {changeLabel ?? ctx.labels.subscription.changeUnits}
      </button>
    {/if}
  </div>
{:else if ctx.card.showUnitChange && detailed}
  <div class={outerClass}>
    <div class={rowClass}>
      <span class={labelClass}>{resolvedLabel}</span>
      <span>{currentUnits}</span>
    </div>
  </div>
{/if}
