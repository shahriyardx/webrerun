// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

type Api = typeof import("./index.js");
let api: Api;

const options = { key: "pk_1", host: "https://rec.example.com" };

beforeEach(async () => {
  vi.resetModules();
  document.head.innerHTML = "";
  delete window.webrerun;
  delete window.webrerunUser;
  delete window.webrerunConsent;
  api = await import("./index.js");
});

function scripts() {
  return document.head.querySelectorAll("script");
}

function fakeRecorder(log: string[] = []) {
  return {
    identify: vi.fn((user: unknown) => log.push("identify:" + JSON.stringify(user))),
    consent: vi.fn((granted: unknown) => log.push("consent:" + granted)),
    track: vi.fn((name: unknown) => log.push("track:" + name)),
  };
}

function load(recorder?: ReturnType<typeof fakeRecorder>) {
  if (recorder) window.webrerun = recorder;
  scripts()[0].dispatchEvent(new Event("load"));
}

describe("init", () => {
  it("adds one async script tag for the project", () => {
    api.init(options);
    const tags = scripts();
    expect(tags).toHaveLength(1);
    expect(tags[0].src).toBe("https://rec.example.com/r.js");
    expect(tags[0].dataset.key).toBe("pk_1");
    expect(tags[0].async).toBe(true);
    expect(tags[0].hasAttribute("nonce")).toBe(false);
  });

  it("ignores a trailing slash or path on the host", () => {
    api.init({ ...options, host: "https://rec.example.com/some/path/" });
    expect(scripts()[0].src).toBe("https://rec.example.com/r.js");
  });

  it("sets the CSP nonce when given", () => {
    api.init({ ...options, nonce: "abc123" });
    expect(scripts()[0].getAttribute("nonce")).toBe("abc123");
  });

  it("adds no second tag when called again", () => {
    api.init(options);
    api.init({ ...options, key: "pk_2" });
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0].dataset.key).toBe("pk_1");
  });

  it("sets user and consent globals for the recorder", () => {
    api.init({ ...options, user: { id: "u1", email: "a@b.com" }, consent: true });
    expect(window.webrerunUser).toEqual({ id: "u1", email: "a@b.com" });
    expect(window.webrerunConsent).toBe(true);
  });

  it("leaves user and consent globals alone when not given", () => {
    window.webrerunUser = { id: "from-page" };
    api.init(options);
    expect(window.webrerunUser).toEqual({ id: "from-page" });
    expect(window.webrerunConsent).toBeUndefined();
  });

  it("never defines window.webrerun itself", () => {
    api.track("early");
    api.init(options);
    expect(window.webrerun).toBeUndefined();
  });

  it("warns instead of throwing on an invalid host and allows a retry", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => api.init({ ...options, host: "rec.example.com" })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(scripts()).toHaveLength(0);
    api.init(options);
    expect(scripts()).toHaveLength(1);
    warn.mockRestore();
  });

  it("adds no tag when the recorder is already on the page and replays the queue", () => {
    api.track("early");
    const recorder = fakeRecorder();
    window.webrerun = recorder;
    api.init(options);
    expect(scripts()).toHaveLength(0);
    expect(recorder.track).toHaveBeenCalledWith("early");
  });
});

describe("queue", () => {
  it("replays calls made before load in call order", () => {
    const log: string[] = [];
    api.identify({ id: "u1" });
    api.init(options);
    api.track("signup", { plan: "pro" });
    api.consent(true);
    const recorder = fakeRecorder(log);
    load(recorder);
    expect(log).toEqual(['identify:{"id":"u1"}', "track:signup", "consent:true"]);
    expect(recorder.track).toHaveBeenCalledWith("signup", { plan: "pro" });
  });

  it("calls the recorder directly after load", () => {
    api.init(options);
    const recorder = fakeRecorder();
    load(recorder);
    api.identify({ id: "u2" });
    expect(recorder.identify).toHaveBeenCalledTimes(1);
    expect(recorder.identify).toHaveBeenCalledWith({ id: "u2" });
  });

  it("drops queued calls when the script fails to load", () => {
    api.track("lost");
    api.init(options);
    scripts()[0].dispatchEvent(new Event("error"));
    const recorder = fakeRecorder();
    window.webrerun = recorder;
    api.track("kept");
    expect(recorder.track).toHaveBeenCalledTimes(1);
    expect(recorder.track).toHaveBeenCalledWith("kept");
  });

  it("does not throw when the recorder loads but does not start", () => {
    api.track("early");
    api.init(options);
    expect(() => load()).not.toThrow();
    const recorder = fakeRecorder();
    window.webrerun = recorder;
    api.track("later");
    expect(recorder.track).toHaveBeenCalledTimes(1);
  });

  it("replays older queued calls first when the recorder appears without init", () => {
    const log: string[] = [];
    api.identify({ id: "u1" });
    window.webrerun = fakeRecorder(log);
    api.identify({ id: "u2" });
    expect(log).toEqual(['identify:{"id":"u1"}', 'identify:{"id":"u2"}']);
  });

  it("keeps at most 100 queued calls", () => {
    for (let i = 0; i < 101; i++) api.track("e" + i);
    api.init(options);
    const recorder = fakeRecorder();
    load(recorder);
    expect(recorder.track).toHaveBeenCalledTimes(100);
    expect(recorder.track).toHaveBeenLastCalledWith("e99");
  });
});
