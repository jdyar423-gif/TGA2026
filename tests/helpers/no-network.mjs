// Preload for tests: any network access through fetch fails loudly.
globalThis.fetch = () => { throw new Error('network access attempted (disabled in test)'); };
