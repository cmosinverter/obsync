// Obsidian runs in a browser engine with DOMParser; Node doesn't have one.
import { JSDOM } from 'jsdom';

globalThis.DOMParser = new JSDOM().window.DOMParser;
