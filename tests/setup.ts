// pixi.js reads `navigator` when it is imported; Node has the global only from version 21.
if (typeof globalThis.navigator === "undefined") {
    Object.defineProperty(globalThis, "navigator", {
        value: { userAgent: "node" },
        configurable: true,
    });
}
