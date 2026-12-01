// Some editor terminals inherit this flag from their own Electron process.
// The desktop app needs Electron to create a window.
delete process.env.ELECTRON_RUN_AS_NODE;
await import('electron/cli.js');
