/// <reference types="vite/client" />
import { type FocusDesktopBridge } from '../electron/preload';

declare global {
  interface Window {
    focusDesktop?: FocusDesktopBridge;
  }
}

export {};
