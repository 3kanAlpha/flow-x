import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, Feed } from "../shared";

const bridge: Bridge = {
  run: (action) => ipcRenderer.invoke("flow", action),
  listen: (callback) => {
    const listener = (_: unknown, key: string, feed: Feed) => callback(key, feed);
    ipcRenderer.on("feed", listener);
    return () => {
      ipcRenderer.removeListener("feed", listener);
    };
  },
};
contextBridge.exposeInMainWorld("flow", bridge);
