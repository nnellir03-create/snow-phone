function createDesktopLayout(desktopApps, habitIds) {
  const homeAppCount = 3;
  const desktopRows = 7;
  const pageSize = desktopRows * 4;
  const labels = new Set([...habitIds, ...desktopApps.map(([label]) => label)]);

  function desktopPageStart(page) {
    return page === 0 ? 0 : homeAppCount + (page - 1) * pageSize;
  }

  function desktopPageFor(slot) {
    return slot < homeAppCount ? 0 : 1 + Math.floor((slot - homeAppCount) / pageSize);
  }

  function savedOrder(version, previous) {
    if (version === 5) return previous;
    if (version !== 4) {
      const apps = previous.filter(label => labels.has(label) && !habitIds.includes(label));
      return [...new Set([...habitIds, ...apps, ...labels])];
    }
    // Keep each old 16-slot page on its own page in the larger grid.
    const oldSize = 16;
    return previous.flatMap((label, index) => {
      const offset = index - homeAppCount;
      if (offset >= 0 && (offset + 1) % oldSize === 0) {
        return [label, ...Array(pageSize - oldSize).fill(null)];
      }
      return [label];
    });
  }

  function desktopLayout({appOrder, desktopLayoutVersion, desktopPageCount}) {
    const requested = Number(desktopPageCount);
    const minimum = Number.isSafeInteger(requested) && requested > 2 ? requested : 2;
    const saved = savedOrder(desktopLayoutVersion, Array.isArray(appOrder) ? appOrder : []);
    const capacity = desktopPageStart(Math.max(desktopPageFor(saved.length - 1) + 1, minimum));
    const remaining = new Set(labels);
    const slots = Array.from({length: capacity}, (_, index) =>
      remaining.delete(saved[index]) ? saved[index] : null);
    for (const label of remaining) {
      const start = label === '感知' ? desktopPageStart(1) : 0;
      let slot = slots.indexOf(null, start);
      if (slot < 0) {
        slot = slots.length;
        slots.push(...Array(pageSize).fill(null));
      }
      slots[slot] = label;
    }
    const count = Math.max(desktopPageFor(slots.findLastIndex(Boolean)) + 1, minimum);
    return {slots, count};
  }

  const rings = new WeakMap();
  function habitRing(widget, value) {
    const progress = Math.min(1, value / widget.goal);
    const cached = rings.get(widget);
    if (cached?.progress === progress) return cached.svg;
    const circle = '<circle cx="96" cy="96" r="84" fill="none" stroke-width="10"';
    const arc = progress > 0 ? circle + ' stroke="#18181b" stroke-linecap="round" transform="rotate(-90 96 96)"' +
      ' pathLength="1" stroke-dasharray="' + progress + ' 1"/>' : '';
    const svg = '<svg viewBox="0 0 192 192" aria-hidden="true">' +
      circle + ' stroke="#18181b22"/>' + arc +
      '<path fill="#18181b" transform="translate(77 47) scale(.4)" d="' + widget.icon + '"/></svg>';
    rings.set(widget, {progress, svg});
    return svg;
  }

  return {desktopRows, desktopPageStart, desktopPageFor, desktopLayout, habitRing};
}
