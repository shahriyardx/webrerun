// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./index.js", () => ({ init: vi.fn(), identify: vi.fn() }));

import { identify, init } from "./index.js";
import { WebRerun } from "./react.js";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const props = { projectKey: "pk_1", host: "https://rec.example.com" };

it("renders nothing and starts the recorder", () => {
  const user = { id: "u1" };
  const { container } = render(<WebRerun {...props} user={user} nonce="abc" />);
  expect(container.innerHTML).toBe("");
  expect(init).toHaveBeenCalledWith({
    key: "pk_1",
    host: "https://rec.example.com",
    user,
    nonce: "abc",
  });
});

it("does not identify without a user", () => {
  render(<WebRerun {...props} />);
  expect(identify).not.toHaveBeenCalled();
});

it("identifies again only when user values change", () => {
  const { rerender } = render(<WebRerun {...props} user={{ id: "u1", email: "a@b.com" }} />);
  expect(identify).toHaveBeenCalledTimes(1);

  rerender(<WebRerun {...props} user={{ id: "u1", email: "a@b.com" }} />);
  expect(identify).toHaveBeenCalledTimes(1);

  rerender(<WebRerun {...props} user={{ id: "u1", email: "new@b.com" }} />);
  expect(identify).toHaveBeenCalledTimes(2);
  expect(identify).toHaveBeenLastCalledWith({ id: "u1", email: "new@b.com" });
});
