export const fullFrame = [[0, 0], [1, 0], [1, 1], [0, 1]];

function validQuad(points) {
  return points.every(([x, y], i) => {
    const [bx, by] = points[(i + 1) % 4];
    const [cx, cy] = points[(i + 2) % 4];
    return (bx - x) * (cy - by) - (by - y) * (cx - bx) > 0.0001;
  });
}

export function setupPerspectiveOverlay(overlay, canvas, getPoints, onMove) {
  const handles = [...overlay.querySelectorAll("button")];
  const polygon = overlay.querySelector("polygon");

  function update() {
    const points = getPoints();
    overlay.hidden = !points;
    if (!points) return;
    const rect = canvas.getBoundingClientRect();
    const parent = overlay.parentElement.getBoundingClientRect();
    const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    const width = canvas.width * scale;
    const height = canvas.height * scale;
    Object.assign(overlay.style, {
      left: (rect.left - parent.left + (rect.width - width) / 2) + "px",
      top: (rect.top - parent.top + (rect.height - height) / 2) + "px",
      width: width + "px",
      height: height + "px",
    });
    polygon.setAttribute("points", points.map(([x, y]) => [x * 100, y * 100].join(",")).join(" "));
    handles.forEach((handle, i) => {
      handle.style.left = points[i][0] * 100 + "%";
      handle.style.top = points[i][1] * 100 + "%";
    });
  }

  function move(i, x, y) {
    const points = getPoints();
    if (!points) return;
    const next = points.slice();
    next[i] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
    if (!validQuad(next)) return;
    points[i] = next[i];
    onMove();
    update();
  }

  handles.forEach((handle, i) => {
    let drag;
    handle.addEventListener("pointerdown", event => {
      const points = getPoints();
      if (!points || event.button !== 0 || drag) return;
      drag = { id: event.pointerId, points, x: event.clientX, y: event.clientY, corner: points[i] };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("lostpointercapture", () => { drag = null; });
    handle.addEventListener("pointermove", event => {
      if (!drag || drag.id !== event.pointerId || getPoints() !== drag.points) return;
      const rect = overlay.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      move(i, drag.corner[0] + (event.clientX - drag.x) / rect.width,
        drag.corner[1] + (event.clientY - drag.y) / rect.height);
    });
    handle.addEventListener("keydown", event => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      const points = getPoints();
      if (!delta || !points || event.altKey || event.ctrlKey || event.metaKey) return;
      const rect = overlay.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 10 : 1;
      move(i, points[i][0] + delta[0] * step / rect.width, points[i][1] + delta[1] * step / rect.height);
    });
  });
  const observer = new ResizeObserver(update);
  observer.observe(canvas);
  observer.observe(overlay.parentElement);
  return update;
}

export function rectifyPerspective(source, points) {
  if (!validQuad(points)) throw new Error("Invalid perspective selection");
  const w = source.width;
  const h = source.height;
  const [a, b, c, d] = points.map(([x, y]) => [x * w, y * h]);
  const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const width = Math.max(1, Math.round((distance(a, b) + distance(d, c)) / 2));
  const height = Math.max(1, Math.round((distance(a, d) + distance(b, c)) / 2));
  // A diagonal selection can multiply the source area. Limit both the
  // synchronous sampling work and destination memory while preserving shape.
  const pixelBudget = Math.min(w * h, 16_000_000);
  const scale = Math.min(1, Math.sqrt(pixelBudget / (width * height)));
  const outputWidth = Math.max(1, Math.min(pixelBudget, Math.floor(width * scale)));
  const outputHeight = Math.max(1, Math.min(Math.floor(pixelBudget / outputWidth), Math.floor(height * scale)));
  const output = document.createElement("canvas");
  output.width = outputWidth;
  output.height = outputHeight;
  const ctx = output.getContext("2d");
  const sourcePixels = source.getContext("2d").getImageData(0, 0, w, h).data;
  const image = ctx.createImageData(output.width, output.height);

  // Map the destination unit square back to the source quadrilateral.
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], dx3 = a[0] - b[0] + c[0] - d[0];
  const dy1 = b[1] - c[1], dy2 = d[1] - c[1], dy3 = a[1] - b[1] + c[1] - d[1];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const k = (dx1 * dy3 - dx3 * dy1) / det;
  const ux = b[0] - a[0] + g * b[0], vx = d[0] - a[0] + k * d[0];
  const uy = b[1] - a[1] + g * b[1], vy = d[1] - a[1] + k * d[1];

  let index = 0;
  for (let row = 0; row < output.height; row++) {
    const v = (row + 0.5) / output.height;
    for (let col = 0; col < output.width; col++, index += 4) {
      const u = (col + 0.5) / output.width;
      const denom = 1 + g * u + k * v;
      const x = Math.max(0, Math.min(w - 1, (a[0] + ux * u + vx * v) / denom - 0.5));
      const y = Math.max(0, Math.min(h - 1, (a[1] + uy * u + vy * v) / denom - 0.5));
      const left = Math.floor(x), top = Math.floor(y);
      const right = Math.min(left + 1, w - 1), bottom = Math.min(top + 1, h - 1);
      const fx = x - left, fy = y - top;
      const tl = (top * w + left) * 4, tr = (top * w + right) * 4;
      const bl = (bottom * w + left) * 4, br = (bottom * w + right) * 4;
      const wa = (1 - fx) * (1 - fy) * sourcePixels[tl + 3];
      const wb = fx * (1 - fy) * sourcePixels[tr + 3];
      const wc = (1 - fx) * fy * sourcePixels[bl + 3];
      const wd = fx * fy * sourcePixels[br + 3];
      const alpha = wa + wb + wc + wd;
      image.data[index + 3] = alpha;
      if (alpha > 0) {
        for (let ch = 0; ch < 3; ch++) {
          image.data[index + ch] = (wa * sourcePixels[tl + ch] + wb * sourcePixels[tr + ch]
            + wc * sourcePixels[bl + ch] + wd * sourcePixels[br + ch]) / alpha;
        }
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return output;
}
