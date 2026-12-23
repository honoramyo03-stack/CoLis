import { AppLocale, translateText } from './translations';

const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'SVG', 'PATH', 'CANVAS']);

const originalTextMap = new WeakMap<Node, string>();
const lastWrittenTextMap = new WeakMap<Node, string>();
const originalAttrMap = new WeakMap<Element, Map<string, string>>();
const lastWrittenAttrMap = new WeakMap<Element, Map<string, string>>();

function shouldSkipText(val: string): boolean {
  const trimmed = val.trim();
  if (trimmed.length < 2) return true;
  if (/^[\d\s:.,/+()%°★☆\-—–·×Arkgjhms]+$/i.test(trimmed)) return true;
  if (/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^\d{6}-\d{4}(?:-\d{1,2})?$/.test(trimmed)) return true;
  return false;
}

function shouldSkipElement(el: Element | null): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    if (cur.hasAttribute('data-no-translate')) return true;
    cur = cur.parentElement;
  }
  return false;
}

function applyTextNode(node: Text, locale: AppLocale): void {
  if (shouldSkipElement(node.parentElement)) return;
  const current = node.nodeValue;
  if (current === null) return;

  const lastWritten = lastWrittenTextMap.get(node);
  let original = originalTextMap.get(node);

  // If React updated the node text to something different than what we last wrote, capture new original
  if (original === undefined || (lastWritten !== undefined && current !== lastWritten)) {
    original = current;
    originalTextMap.set(node, original);
  }

  if (locale === 'fr') {
    if (current !== original) {
      node.nodeValue = original;
    }
    lastWrittenTextMap.set(node, original);
    return;
  }

  if (shouldSkipText(original)) return;
  const translated = translateText(original, locale);
  if (translated !== current) {
    node.nodeValue = translated;
  }
  lastWrittenTextMap.set(node, translated);
}

function applyElementAttrs(el: Element, locale: AppLocale): void {
  if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-no-translate')) return;

  let origAttrs = originalAttrMap.get(el);
  let writtenAttrs = lastWrittenAttrMap.get(el);

  for (const attr of TRANSLATABLE_ATTRS) {
    const current = el.getAttribute(attr);
    if (current === null) continue;

    if (!origAttrs) {
      origAttrs = new Map<string, string>();
      originalAttrMap.set(el, origAttrs);
    }
    if (!writtenAttrs) {
      writtenAttrs = new Map<string, string>();
      lastWrittenAttrMap.set(el, writtenAttrs);
    }

    const lastWritten = writtenAttrs.get(attr);
    let original = origAttrs.get(attr);
    if (original === undefined || (lastWritten !== undefined && current !== lastWritten)) {
      original = current;
      origAttrs.set(attr, original);
    }

    if (locale === 'fr') {
      if (current !== original) el.setAttribute(attr, original);
      writtenAttrs.set(attr, original);
      continue;
    }

    if (shouldSkipText(original)) continue;
    const translated = translateText(original, locale);
    if (translated !== current) {
      el.setAttribute(attr, translated);
    }
    writtenAttrs.set(attr, translated);
  }
}

export function translateSubtree(root: Node, locale: AppLocale): void {
  if (root.nodeType === Node.TEXT_NODE) {
    applyTextNode(root as Text, locale);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;

  if (root.nodeType === Node.ELEMENT_NODE) {
    const el = root as Element;
    if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-no-translate')) return;
    applyElementAttrs(el, locale);
  }

  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let cur: Node | null = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) {
      applyTextNode(cur as Text, locale);
    } else if (cur.nodeType === Node.ELEMENT_NODE) {
      applyElementAttrs(cur as Element, locale);
    }
    cur = walker.nextNode();
  }
}

export function installDomTranslator(getLocale: () => AppLocale): () => void {
  if (typeof window === 'undefined' || !document.body) return () => {};

  let rafId: number | null = null;
  let dirty = false;
  let applying = false;

  const flush = () => {
    rafId = null;
    if (!dirty || applying) return;
    dirty = false;
    applying = true;
    try {
      translateSubtree(document.body, getLocale());
    } finally {
      applying = false;
    }
  };

  const schedule = () => {
    dirty = true;
    if (rafId === null) {
      rafId = window.requestAnimationFrame(flush);
    }
  };

  const observer = new MutationObserver(() => {
    if (applying) return;
    schedule();
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATABLE_ATTRS],
  });

  // Initial pass
  applying = true;
  try {
    translateSubtree(document.body, getLocale());
  } finally {
    applying = false;
  }

  return () => {
    observer.disconnect();
    if (rafId !== null) window.cancelAnimationFrame(rafId);
  };
}
