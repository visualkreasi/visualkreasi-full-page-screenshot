// Injected into the page only when the user starts a capture (activeTab), in the extension's
// isolated world. It scrolls through the page once, then screen by screen; hides fixed elements
// after the first tile, turns sticky elements into normal ones so they are not repeated, and
// restores everything afterwards.
// It reads layout only (sizes, positions, computed position values), never page text, and
// sends nothing anywhere: the background calls the functions below and gets numbers back.
(function () {
  if (globalThis.vkFullPageScreenshot !== undefined) {
    return;
  }

  // Changes made to inline styles: element -> Map(property -> {value, priority}), and the
  // style attribute as it was before the first change: element -> {attribute, cssText}.
  // Restored in restore().
  let changed = new Map();
  let original = new Map();
  let fixed = new Set();
  let startFixed = new Set();
  let active = false;
  let container = null;
  let startX = 0;
  let startY = 0;
  let containerStartX = 0;
  let containerStartY = 0;

  function setInline(element, property, value) {
    if (!changed.has(element)) {
      changed.set(element, new Map());
      original.set(element, { attribute: element.getAttribute('style'), cssText: element.style.cssText });
    }
    const saved = changed.get(element);
    if (!saved.has(property)) {
      saved.set(property, { value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) });
    }
    element.style.setProperty(property, value, 'important');
  }

  // Every element of the document, including those inside open shadow roots.
  function allElements() {
    const found = [];
    const stack = [document.documentElement];
    while (stack.length > 0) {
      const element = stack.pop();
      found.push(element);
      if (element.shadowRoot) {
        for (let i = element.shadowRoot.children.length - 1; i >= 0; i--) {
          stack.push(element.shadowRoot.children[i]);
        }
      }
      for (let i = element.children.length - 1; i >= 0; i--) {
        stack.push(element.children[i]);
      }
    }
    return found;
  }

  // A fixed element stays in place while the page scrolls, unless an ancestor gives it a
  // containing block (transform, filter, perspective, contain, will-change, container-type),
  // in which case it scrolls with that ancestor and must not be hidden.
  function staysInViewport(element) {
    let node = element.parentNode;
    while (node !== null) {
      if (node instanceof ShadowRoot) {
        node = node.host;
        continue;
      }
      if (!(node instanceof Element)) {
        return true;
      }
      const style = getComputedStyle(node);
      const contain = style.contain;
      const willChange = style.willChange;
      if (style.transform !== 'none' || style.perspective !== 'none' || style.filter !== 'none'
        || (style.backdropFilter !== undefined && style.backdropFilter !== 'none')
        || style.translate !== 'none' || style.rotate !== 'none' || style.scale !== 'none'
        || /paint|layout|strict|content/.test(contain)
        || /transform|perspective|filter|translate|rotate|scale/.test(willChange)
        || (style.containerType !== undefined && style.containerType !== 'normal')) {
        return false;
      }
      node = node.parentNode;
    }
    return true;
  }

  // Turns sticky elements into static ones (same place in the page, no repeating) and
  // remembers fixed elements. When hide is true, fixed elements are made invisible.
  // atStart is true only for the scan in prepare(): fixed elements found then are recorded in
  // startFixed.
  // Scroll stories: an element at least as large as the viewport that is sticky, or that
  // becomes fixed only while the page scrolls (pinned by a script such as GSAP ScrollTrigger),
  // is the content of that part of the page, not a header: it is left as it is, so every
  // screen shows it as the page does. A viewport-sized element that is already fixed at the
  // start (a popup backdrop, a background) is treated like any other fixed element.
  // An element that stops being fixed (the end of a pin) is shown again.
  function scan(hide, atStart) {
    const viewWidth = container !== null ? container.clientWidth : document.documentElement.clientWidth;
    const viewHeight = container !== null ? container.clientHeight : document.documentElement.clientHeight;
    for (const element of allElements()) {
      const position = getComputedStyle(element).position;
      let keepFixed = false;
      if (position === 'sticky' || position === '-webkit-sticky') {
        const rect = element.getBoundingClientRect();
        if (rect.width < viewWidth - 1 || rect.height < viewHeight - 1) {
          setInline(element, 'position', 'static');
        }
      } else if (position === 'fixed' && staysInViewport(element)) {
        if (atStart) {
          startFixed.add(element);
          keepFixed = true;
        } else {
          const rect = element.getBoundingClientRect();
          keepFixed = startFixed.has(element) || rect.width < viewWidth - 1 || rect.height < viewHeight - 1;
        }
      }
      if (keepFixed) {
        fixed.add(element);
      } else if (fixed.has(element)) {
        // Shown again: the opacity and transition set below are put back, unless the page
        // replaced them meanwhile.
        fixed.delete(element);
        const saved = changed.get(element);
        for (const [property, value] of [['opacity', '0'], ['transition', 'none']]) {
          if (saved !== undefined && saved.has(property)) {
            const before = saved.get(property);
            if (element.style.getPropertyValue(property) === value && element.style.getPropertyPriority(property) === 'important') {
              if (before.value === '') {
                element.style.removeProperty(property);
              } else {
                element.style.setProperty(property, before.value, before.priority);
              }
            }
            saved.delete(property);
          }
        }
      }
    }
    if (hide) {
      for (const element of fixed) {
        setInline(element, 'transition', 'none');
        setInline(element, 'opacity', '0');
      }
    }
  }

  // Waits for the page to paint the new scroll position: two animation frames, or 300 ms
  // when animation frames do not run.
  function painted() {
    return new Promise(function (done) {
      const timer = setTimeout(done, 300);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          clearTimeout(timer);
          done();
        });
      });
    });
  }

  function viewport() {
    return {
      viewWidth: document.documentElement.clientWidth,
      viewHeight: document.documentElement.clientHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      zoom: window.visualViewport ? window.visualViewport.scale : 1,
    };
  }

  // The largest element scrolled on its own when the document itself does not scroll
  // (web apps with a fixed frame). Only elements fully inside the viewport and covering at
  // least a quarter of it are used.
  function findContainer(elements, view) {
    let best = null;
    let bestArea = 0;
    for (const element of elements) {
      if (element === document.documentElement || element === document.body) {
        continue;
      }
      if (element.scrollHeight <= element.clientHeight + 1 || element.clientHeight < 1 || element.clientWidth < 1) {
        continue;
      }
      const overflow = getComputedStyle(element).overflowY;
      if (overflow !== 'auto' && overflow !== 'scroll' && overflow !== 'overlay') {
        continue;
      }
      const area = element.clientWidth * element.clientHeight;
      if (area > bestArea) {
        best = element;
        bestArea = area;
      }
    }
    if (best === null || bestArea < view.viewWidth * view.viewHeight / 4) {
      return null;
    }
    return best;
  }

  function containerBox(element) {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left + element.clientLeft,
      top: rect.top + element.clientTop,
      width: element.clientWidth,
      height: element.clientHeight,
    };
  }

  function prepare() {
    if (active) {
      return { error: 'busy' };
    }
    const before = viewport();
    if (Math.abs(before.zoom - 1) > 0.001) {
      return { error: 'pinch-zoom' };
    }
    active = true;
    changed = new Map();
    original = new Map();
    fixed = new Set();
    startFixed = new Set();
    container = null;
    startX = window.scrollX;
    startY = window.scrollY;
    // The scrolled area is chosen first, because scan() compares element sizes with it.
    // Sticky elements becoming static does not change any scroll size.
    const view = viewport();
    const root = document.scrollingElement || document.documentElement;
    let mode = 'viewport';
    if (root.scrollHeight > view.viewHeight) {
      mode = 'document';
    } else {
      const found = findContainer(allElements(), view);
      if (found !== null) {
        setInline(found, 'scrollbar-width', 'none');
        setInline(found, 'scroll-behavior', 'auto');
        setInline(found, 'scroll-snap-type', 'none');
        const box = containerBox(found);
        const inside = box.left >= -0.5 && box.top >= -0.5
          && box.left + box.width <= view.viewWidth + 0.5 && box.top + box.height <= view.viewHeight + 0.5;
        if (inside) {
          container = found;
          containerStartX = found.scrollLeft;
          containerStartY = found.scrollTop;
          mode = 'container';
        }
      }
    }
    scan(false, true);
    if (mode === 'document') {
      return Object.assign({ mode: 'document', total: root.scrollHeight }, view);
    }
    if (mode === 'container') {
      return Object.assign({ mode: 'container', total: container.scrollHeight, box: containerBox(container) }, view);
    }
    return Object.assign({ mode: 'viewport', total: view.viewHeight }, view);
  }

  // Scrolls once through the page (or the container) from the top, half a screen at a time,
  // painting each position, before the capture. Pages that show content only once it scrolls
  // into view (reveal animations) then show it already, also at the bottom edge of a captured
  // screen. Goes down to limit CSS pixels at most. Returns the height to capture measured
  // afterwards, because the page can become longer meanwhile.
  async function visit(limit) {
    if (!active) {
      return { error: 'not-prepared' };
    }
    const root = document.scrollingElement || document.documentElement;
    const viewHeight = container !== null ? container.clientHeight : document.documentElement.clientHeight;
    const step = Math.max(1, Math.floor(viewHeight / 2));
    let y = 0;
    for (;;) {
      // A hidden page (another tab in front, a minimized window) paints no new frames.
      if (document.visibilityState !== 'visible') {
        return { error: 'hidden' };
      }
      const total = container !== null ? container.scrollHeight : root.scrollHeight;
      const last = Math.max(0, Math.min(total, limit) - viewHeight);
      const next = Math.min(y, last);
      if (container !== null) {
        container.scrollTo({ left: containerStartX, top: next, behavior: 'instant' });
      } else {
        window.scrollTo({ left: startX, top: next, behavior: 'instant' });
      }
      await painted();
      if (next >= last) {
        break;
      }
      y = next + step;
    }
    return { total: container !== null ? container.scrollHeight : root.scrollHeight };
  }

  async function scrollTo(y, hide) {
    if (!active) {
      return { error: 'not-prepared' };
    }
    if (container !== null) {
      container.scrollTo({ left: containerStartX, top: y, behavior: 'instant' });
    } else {
      window.scrollTo({ left: startX, top: y, behavior: 'instant' });
    }
    // Scan after the page handled the scroll: some pages make a header fixed only once
    // scrolled. Then paint again with those elements hidden.
    await painted();
    scan(hide, false);
    await painted();
    const view = viewport();
    const reached = container !== null ? container.scrollTop : window.scrollY;
    const box = container !== null ? containerBox(container) : null;
    return Object.assign({ y: reached, box: box, visible: document.visibilityState === 'visible' }, view);
  }

  // A hidden page (another tab in front, a minimized window) is not painted again: a capture
  // then returns an old frame (measured in Brave 159: minimizing the window during a capture
  // gave a picture with 5,553 wrong rows of 12,000).
  function visibility() {
    return { visible: document.visibilityState === 'visible' };
  }

  function restore() {
    if (!active) {
      return { restored: false };
    }
    const elements = Array.from(changed.keys()).reverse();
    for (const element of elements) {
      for (const [property, saved] of changed.get(element)) {
        if (saved.value === '') {
          element.style.removeProperty(property);
        } else {
          element.style.setProperty(property, saved.value, saved.priority);
        }
      }
      // When the page did not change this element's inline style meanwhile, put back the
      // attribute text exactly as it was (setProperty rewrites it in a normalized form).
      // The attribute is read first: Chromium writes CSSOM changes to the attribute lazily,
      // and without this read a later read writes style="" back after removeAttribute
      // (measured in Brave 159).
      const before = original.get(element);
      const current = element.getAttribute('style');
      if (element.style.cssText === before.cssText) {
        if (before.attribute === null) {
          element.removeAttribute('style');
        } else if (current !== before.attribute) {
          element.setAttribute('style', before.attribute);
        }
      }
    }
    if (container !== null) {
      container.scrollTo({ left: containerStartX, top: containerStartY, behavior: 'instant' });
    }
    window.scrollTo({ left: startX, top: startY, behavior: 'instant' });
    changed = new Map();
    original = new Map();
    fixed = new Set();
    startFixed = new Set();
    container = null;
    active = false;
    return { restored: true };
  }

  Object.defineProperty(globalThis, 'vkFullPageScreenshot', {
    value: Object.freeze({ prepare: prepare, visit: visit, scrollTo: scrollTo, visibility: visibility, restore: restore }),
    writable: false,
    configurable: false,
  });
})();
