"use client";

/**
 * Settings panels, each in its own chunk. next/dynamic splits code only when called
 * from a client module, so the server page imports these instead of the panels
 * directly: a tab loads just its own panel (keeps /settings < 150 KB).
 */
import dynamic from "next/dynamic";

export const KeysPanel = dynamic(() => import("./keys-panel").then((m) => m.KeysPanel));
export const ProviderKeyPanel = dynamic(() =>
  import("./provider-key-panel").then((m) => m.ProviderKeyPanel),
);
export const ModelPricesPanel = dynamic(() =>
  import("./model-prices-panel").then((m) => m.ModelPricesPanel),
);
export const ScoreRulesPanel = dynamic(() =>
  import("./score-rules-panel").then((m) => m.ScoreRulesPanel),
);
export const AlertsPanel = dynamic(() => import("./alerts-panel").then((m) => m.AlertsPanel));
