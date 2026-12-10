// The parts of Kratos's flow JSON (ui container, nodes, messages) these pages read.
// Kratos documents them at https://www.ory.sh/docs/kratos/concepts/ui-user-interface.

export type UiText = {
  id: number;
  text: string;
  type: "info" | "error" | "success" | string;
  context?: { secrets?: UiText[] } & Record<string, unknown>;
};

export type UiNodeAttributes = {
  node_type?: string;
  id?: string;
  name?: string;
  type?: string;
  value?: unknown;
  required?: boolean;
  disabled?: boolean;
  autocomplete?: string;
  pattern?: string;
  maxlength?: number;
  onclickTrigger?: string;
  onloadTrigger?: string;
  // script
  src?: string;
  async?: boolean;
  integrity?: string;
  crossorigin?: string;
  referrerpolicy?: string;
  // img and a
  width?: number;
  height?: number;
  href?: string;
  title?: UiText;
  // text
  text?: UiText;
};

export type UiNode = {
  type: "input" | "text" | "img" | "a" | "script" | "div" | string;
  group: string;
  attributes: UiNodeAttributes;
  messages: UiText[];
  meta: { label?: UiText };
};

export type UiContainer = {
  action: string;
  method: string;
  nodes: UiNode[];
  messages?: UiText[];
};
