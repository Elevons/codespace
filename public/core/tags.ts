export const TAG_VOCABULARY = ["entry", "orchestrate", "core", "data", "io", "ui", "config", "test"] as const;

export type Tag = typeof TAG_VOCABULARY[number];

export const TAG_COLORS: Record<Tag, string> = {
  entry: "#f0883e", orchestrate: "#d2a8ff", core: "#58a6ff", data: "#7ee787",
  io: "#ff7b72", ui: "#39d2c0", config: "#8b949e", test: "#e3b341",
};

// The grey of a thing stepped back, filtered out, or without a colour.
export const QuietHex = "#6e7681";
