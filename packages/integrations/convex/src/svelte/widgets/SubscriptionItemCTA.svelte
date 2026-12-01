<!--
  @component
  The card's call to action: checkout, a plan or interval switch, an app-owned
  plan's activation, contact sales, or the scheduled plan's disabled button.
  Renders nothing on the card the customer has, where `ItemCancel` and
  `ItemUnitPicker` take over.
-->
<script lang="ts">
  import { getSubscriptionItemContext } from "./subscriptionItemContext.js";
  import { partClass, planCardClasses } from "../../core/planCardClasses.js";

  interface Props {
    /** Class of the button or link. */
    class?: string;
    /** Label of a checkout or an activation, replacing the card's own. */
    checkoutLabel?: string;
    /** Label of a plan or interval switch, replacing the card's own. */
    switchLabel?: string;
  }

  let {
    class: className = undefined,
    checkoutLabel = undefined,
    switchLabel = undefined,
  }: Props = $props();

  const ctx = getSubscriptionItemContext();
  const action = $derived(ctx.card.action);
  let pending = $state(false);

  const label = $derived.by(() => {
    switch (action?.kind) {
      case "checkout":
        return checkoutLabel ?? action.label;
      case "switch":
        return switchLabel ?? action.label;
      case "app-plan":
        return action.mode === "switch"
          ? (switchLabel ?? action.label)
          : (checkoutLabel ?? action.label);
      default:
        return action?.kind === "none" || !action ? "" : action.label;
    }
  });
  const buttonClass = (defaults: string) => partClass(ctx.unstyled, defaults, className ?? ctx.classes.cta);
  const toneClass = $derived(
    ctx.isRecommended ? planCardClasses.cta.filled : planCardClasses.cta.faded,
  );
  // Disabled while in flight, so a second press never opens a second checkout.
  // The button frees itself however the action ends, a synchronous throw
  // included; the failure itself still reaches the app.
  const run = async () => {
    const runAction = ctx.runAction;
    if (pending || !runAction) return;
    pending = true;
    try {
      await runAction();
    } finally {
      pending = false;
    }
  };
  // A checkout or a paid switch keeps its click to itself, so a clickable
  // container around the card doesn't act on it too.
  const runOwnClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void run();
  };
</script>

{#if action?.kind === "scheduled"}
  <button type="button" disabled class={buttonClass(planCardClasses.cta.scheduled)}>
    {label}
  </button>
{:else if action?.kind === "switch" || action?.kind === "checkout"}
  <button
    type="button"
    class={buttonClass(toneClass)}
    disabled={(action.kind === "switch" ? ctx.disableSwitch : ctx.disableCheckout) || pending}
    aria-busy={pending}
    onclick={runOwnClick}
  >
    {label}
  </button>
{:else if action?.kind === "app-plan"}
  <button
    type="button"
    class={buttonClass(planCardClasses.cta.appPlan)}
    disabled={ctx.disableSwitch}
    onclick={() => void run()}
  >
    {label}
  </button>
{:else if action?.kind === "contact"}
  {#if action.href}
    <a href={action.href} class={buttonClass(planCardClasses.cta.contact)}>{label}</a>
  {:else}
    <button type="button" class={buttonClass(planCardClasses.cta.contact)} onclick={() => void run()}>
      {label}
    </button>
  {/if}
{:else if action?.kind === "unconfigured"}
  <span class={buttonClass(planCardClasses.cta.unconfigured)}>{label}</span>
{/if}
