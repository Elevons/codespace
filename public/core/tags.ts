export const TAG_VOCABULARY = ["entry", "orchestrate", "core", "data", "io", "ui", "config", "test"] as const;

export type Tag = typeof TAG_VOCABULARY[number];

// The grey of a thing stepped back, filtered out, or without a colour.
export const QuietHex = "#6e7681";

// The grey of a thing that has no colour of its own: an unknown tag, an unassigned subsystem.
export const UnassignedHex = "#8b949e";

// The blue-grey a wire takes when it has no hue of its own.
export const SlateHex = "#8b98a8";

export const TAG_COLORS: Record<Tag, string> = {
  entry: "#f0883e", orchestrate: "#d2a8ff", core: "#58a6ff", data: "#7ee787",
  io: "#ff7b72", ui: "#39d2c0", config: UnassignedHex, test: "#e3b341",
};
