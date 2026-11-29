// The platform's own DOMException replaces the polyfill, as the original package's deprecation notice advises.
module.exports = globalThis.DOMException;
