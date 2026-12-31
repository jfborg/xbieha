import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { ArrowLeft, ArrowUpRight, Brush, Check, Download, Eraser, Eye, FolderPlus, ImagePlus, LockKeyhole, Redo2, Sparkles, Stamp, Undo2, X } from 'lucide-react';
import { imageFromSource, createProject, loadPhoto } from './model';
import type { Project } from './model';
import { canvasBlob, downloadBlob, renderProject } from './render';
import { saveProject } from './storage';
import { desktop, registerDesktopSave, saveDesktopFile } from './desktop.ts';
import { fileName } from './fileName.ts';
import { inspectImageMetadata, cleanImageExport } from './imageMetadata.ts';
import type { MetadataReport } from './imageMetadata.ts';
import { cloneStroke, FULL_LIMIT, HEAL_EDGE, maskOverlay, paintMask, readTile, SMALL_LIMIT, strokeBounds, tileBytes, tileKeys, workingSize, writeTile } from './retouchPixels.ts';
import type { Area, Pixels, Point, Tile } from './retouchPixels.ts';
import { saveRetouchedFile } from './retouchSave.ts';
import type { VideoSaveHost } from './videoSave.ts';
import './retouch.css';

type PhotoInfo = { name: string; width: number; height: number; originalWidth: number; originalHeight: number };
type Step = { tiles: Tile[]; count: number; version: number };
type Tool = 'heal' | 'erase' | 'clone';
const view = (data: Uint8ClampedArray, width: number, height: number) => new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height);
const HISTORY_BYTES = 400 * 1024 * 1024;

// Decode at full size, or the largest size this device can really draw. Browsers
// can return a blank canvas instead of an error, so test the far corner first.
function decode(image: ImageBitmap): Pixels {
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  for (const limit of [touchDevice ? SMALL_LIMIT : FULL_LIMIT, SMALL_LIMIT, HEAL_EDGE ** 2]) {
    const { width, height } = workingSize(image.width, image.height, limit), surface = document.createElement('canvas');
    try {
      surface.width = width; surface.height = height;
      const ctx = surface.getContext('2d', { willReadFrequently: true })!;
      ctx.fillRect(width - 1, height - 1, 1, 1);
      if (ctx.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) continue;
      ctx.clearRect(width - 1, height - 1, 1, 1); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(image, 0, 0, width, height);
      return { width, height, data: ctx.getImageData(0, 0, width, height).data };
    } catch { /* Not enough memory at this size: try a smaller one. */ }
    finally { surface.width = surface.height = 1; }
  }
  throw new Error('This photo is too large for this device. Please resize it first.');
}

export default function RetouchStudio({ active, onBack, onKeep, notify }: { active: boolean; onBack: () => void; onKeep: (project: Project) => void; notify: (message: string) => void }) {
  const [photo, setPhoto] = useState<PhotoInfo | null>(null), [report, setReport] = useState<MetadataReport | null>(null);
  const [tool, setTool] = useState<Tool>('heal'), [brush, setBrush] = useState(30), [zoom, setZoom] = useState(100);
  const [, setRevision] = useState(0), [count, setCount] = useState(0), [busy, setBusy] = useState(false), [progress, setProgress] = useState(0), [healing, setHealing] = useState(false);
  const [error, setError] = useState(''), [compare, setCompare] = useState(false), [source, setSource] = useState<Point | null>(null), [picking, setPicking] = useState(false);
  const [format, setFormat] = useState('png'), [prepared, setPrepared] = useState<{ file: File; url: string } | null>(null), [saving, setSaving] = useState(false), [exportOpen, setExportOpen] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null), [replaceOpen, setReplaceOpen] = useState(false);
  const exportButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null), canvas = useRef<HTMLCanvasElement>(null), overlay = useRef<HTMLCanvasElement>(null), preview = useRef<HTMLDivElement>(null), viewport = useRef<HTMLDivElement>(null);
  const pixels = useRef<Pixels | null>(null), originals = useRef(new Map<number, Tile>()), mask = useRef(new Uint8Array());
  const past = useRef<Step[]>([]), future = useRef<Step[]>([]), worker = useRef<Worker | null>(null);
  const stroke = useRef<{ pointer: number; clone: boolean; previous: Point; start: Point; held: Map<number, Tile> } | null>(null);
  const touches = useRef(new Map<number, Point>()), panning = useRef(false), touchStart = useRef<{ source: Point | null; picking: boolean }>({ source: null, picking: false });
  // Each distinct set of pixels has a version. Only the opened, saved and kept
  // versions are safe to discard, including when Undo returns to one of them.
  const version = useRef(0), lastVersion = useRef(0), safeVersions = useRef(new Set<number>([0])), keptCopies = useRef(0);
  const operation = useRef(0), preparedUrl = useRef('');
  const edited = () => { version.current = ++lastVersion.current; };
  const unsavedPixels = () => !!pixels.current && !safeVersions.current.has(version.current);
  const unsavedWork = () => unsavedPixels() || !!count;
  const scale = photo ? Math.max(1, Math.max(photo.width, photo.height) / HEAL_EDGE) : 1;
  const overlayStep = (image: Pixels) => Math.ceil(Math.max(image.width, image.height) / HEAL_EDGE);
  const wholePhoto = (image: Pixels): Area => ({ x: 0, y: 0, width: image.width, height: image.height });
  // History keeps the squares each step changed, up to six steps.
  function remember(tiles: Tile[], before: number) {
    past.current = [...past.current.slice(-5), { tiles, count, version: before }]; future.current = [];
    while (past.current.length > 1 && past.current.reduce((sum, step) => sum + tileBytes(step.tiles), 0) > HISTORY_BYTES) past.current.shift();
  }
  // Save squares before they change, and once per photo for Compare original.
  function hold(keys: number[], held: Map<number, Tile>, parts: { data?: boolean; mask?: boolean }) {
    for (const key of keys) {
      if (held.has(key)) continue;
      const tile = readTile(key, pixels.current!, mask.current, parts); held.set(key, tile);
      if (tile.data && !originals.current.has(key)) originals.current.set(key, tile);
    }
  }

  function draw() {
    const image = pixels.current;
    if (!image || !canvas.current || !overlay.current) return;
    const step = overlayStep(image), resize = (layer: HTMLCanvasElement, width: number, height: number) => { if (layer.width !== width) layer.width = width; if (layer.height !== height) layer.height = height; };
    resize(canvas.current, image.width, image.height); resize(overlay.current, Math.ceil(image.width / step), Math.ceil(image.height / step));
    canvas.current.getContext('2d')!.putImageData(view(image.data, image.width, image.height), 0, 0);
    drawSelection(wholePhoto(image)); if (compare) drawCompared();
  }
  function drawSelection(area: Area) {
    const image = pixels.current!, step = overlayStep(image), x = Math.floor(area.x / step) * step, y = Math.floor(area.y / step) * step;
    const width = Math.min(image.width, Math.ceil((area.x + area.width) / step) * step) - x, height = Math.min(image.height, Math.ceil((area.y + area.height) / step) * step) - y;
    overlay.current?.getContext('2d')!.putImageData(view(maskOverlay(mask.current, image.width, { x, y, width, height }, step), Math.ceil(width / step), Math.ceil(height / step)), x / step, y / step);
  }
  function drawPixels(area: Area) { const image = pixels.current!; canvas.current?.getContext('2d')!.putImageData(view(image.data, image.width, image.height), 0, 0, area.x, area.y, area.width, area.height); }
  function drawTiles(tiles: Tile[]) { for (const tile of tiles) { if (tile.data) drawPixels(tile); if (tile.mask) drawSelection(tile); } }
  // Only squares changed since opening can differ from the original.
  function drawCompared() { for (const tile of originals.current.values()) if (compare) canvas.current?.getContext('2d')!.putImageData(view(tile.data!, tile.width, tile.height), tile.x, tile.y); else drawPixels(tile); }
  // While brushing, refresh only the pixels under this movement.
  function drawStroke(from: Point, to: Point, clone: boolean) {
    const image = pixels.current, area = image && strokeBounds(from, to, brush / 2, image.width, image.height);
    if (!image || !area || !canvas.current || !overlay.current) return;
    if (clone) drawPixels(area); else drawSelection(area);
  }
  function changed(selected: number) { setCount(selected); setRevision(v => v + 1); setPrepared(null); setError(''); }
  useEffect(draw, [photo]);
  useEffect(() => { if (pixels.current) drawCompared(); }, [compare]);
  useEffect(() => { if (preparedUrl.current) URL.revokeObjectURL(preparedUrl.current); preparedUrl.current = prepared?.url || ''; }, [prepared]);
  useEffect(() => () => { operation.current++; worker.current?.terminate(); if (preparedUrl.current) URL.revokeObjectURL(preparedUrl.current); }, []);
  useEffect(() => { setPrepared(null); }, [format]);
  useEffect(() => {
    if (!exportOpen && !replaceOpen) return;
    const prior = document.activeElement as HTMLElement | null, dialog = preview.current;
    dialog?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) { setExportOpen(false); setReplaceOpen(false); }
      if (event.key === 'Tab') {
        const items = Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), a[href]') || []);
        if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); (prior?.isConnected && prior !== document.body ? prior : exportButton.current)?.focus(); };
  }, [exportOpen, replaceOpen, saving]);
  const leaveHandler = useRef<(event: BeforeUnloadEvent) => void>(() => {});
  leaveHandler.current = event => { if (unsavedWork()) { event.preventDefault(); event.returnValue = ''; } };
  useEffect(() => {
    // Electron would silently refuse to close; the Mac app keeps a copy instead.
    if (desktop) return;
    const leave = (event: BeforeUnloadEvent) => leaveHandler.current(event);
    window.addEventListener('beforeunload', leave); return () => window.removeEventListener('beforeunload', leave);
  }, []);
  useEffect(() => registerDesktopSave('retouch', async () => {
    if (!photo || !unsavedPixels()) return;
    const current = version.current, project = await retouchedProject(photo), thumbnail = document.createElement('canvas');
    await renderProject(thumbnail, project, 340);
    await saveProject({ ...project, thumbnail: thumbnail.toDataURL('image/jpeg', .7) });
    keptCopies.current++; safeVersions.current.add(current);
  }), [photo]);
  const shortcutHandler = useRef<(event: globalThis.KeyboardEvent) => void>(() => {});
  shortcutHandler.current = event => {
    if (!active || !photo || exportOpen || replaceOpen || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
    event.preventDefault(); undo(event.shiftKey);
  };
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => shortcutHandler.current(event);
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);

  async function open(file: File) {
    if (busy || saving) return;
    const job = ++operation.current; setBusy(true); setError('');
    let image: ImageBitmap | undefined;
    try {
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)) throw new Error('Choose a JPEG, PNG, WebP or AVIF image. Export HEIC to JPEG first.');
      if (file.size > 35 * 1024 * 1024) throw new Error('Please choose an image smaller than 35 MB.');
      image = await createImageBitmap(file);
      const loaded = { width: image.width, height: image.height };
      if (loaded.width * loaded.height > FULL_LIMIT) throw new Error('Please resize this image below 50 megapixels first.');
      if (loaded.width < 16 || loaded.height < 16) throw new Error('Please choose a photo at least 16 pixels wide and tall.');
      let metadata: MetadataReport;
      try { metadata = inspectImageMetadata(new Uint8Array(await file.arrayBuffer())); } catch { metadata = { supported: false, labels: [] }; }
      if (operation.current !== job) return;
      const decoded = decode(image), { width, height } = decoded;
      pixels.current = decoded; originals.current = new Map(); mask.current = new Uint8Array(width * height); past.current = []; future.current = [];
      edited(); safeVersions.current = new Set([version.current]); keptCopies.current = 0; stroke.current = null;
      setPhoto({ name: file.name.replace(/\.[^.]+$/, ''), width, height, originalWidth: loaded.width, originalHeight: loaded.height }); setReport(metadata);
      setSource(null); setPicking(false); setCompare(false); setZoom(100); setTool('heal'); setBrush(Math.round(30 * Math.max(1, Math.max(width, height) / HEAL_EDGE))); setExportOpen(false); window.scrollTo({ top: 0, behavior: 'instant' }); changed(0);
    } catch (reason) { if (operation.current === job) setError(reason instanceof Error ? reason.message : 'Could not open this photo.'); }
    finally { image?.close(); if (operation.current === job) setBusy(false); if (input.current) input.current.value = ''; }
  }
  async function demo() {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const ctx = c.getContext('2d')!; ctx.drawImage(await imageFromSource('/samples/coast.jpg'), 0, 0, 1200, 800);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = 'bold 46px sans-serif'; ctx.fillText('SAMPLE', 75, 680);
    const blob = await canvasBlob(c, 'png'); await open(new File([blob], 'Retouch practice.png', { type: 'image/png' }));
  }
  function point(event: PointerEvent<HTMLCanvasElement>): Point {
    const b = event.currentTarget.getBoundingClientRect(), image = pixels.current!;
    return { x: Math.max(0, Math.min(image.width - 1, (event.clientX - b.left) / b.width * image.width)), y: Math.max(0, Math.min(image.height - 1, (event.clientY - b.top) / b.height * image.height)) };
  }
  function begin(p: Point, pointer = -1) {
    if (!pixels.current || busy || compare) return;
    if (picking || (tool === 'clone' && !source)) { setSource(p); setPicking(false); setError(''); return; }
    stroke.current = { pointer, clone: tool === 'clone', start: p, previous: p, held: new Map() }; paint(p);
  }
  function paint(p: Point) {
    const s = stroke.current, image = pixels.current;
    if (!s || !image) return;
    const area = strokeBounds(s.previous, p, brush / 2, image.width, image.height);
    if (area) hold(tileKeys(area, image.width), s.held, s.clone ? { data: true } : { mask: true });
    if (s.clone && source) cloneStroke(image, image, s.previous, p, { x: source.x - s.start.x, y: source.y - s.start.y }, brush / 2, s.held);
    else paintMask(mask.current, image.width, image.height, s.previous, p, brush / 2, tool === 'erase');
    drawStroke(s.previous, p, s.clone); s.previous = p;
  }
  function finish() {
    const s = stroke.current; if (!s) return;
    const tiles = [...s.held.values()]; let selected = count; stroke.current = null; remember(tiles, version.current);
    if (s.clone) edited();
    else for (const tile of tiles) { const now = readTile(tile.key, pixels.current!, mask.current, { mask: true }).mask!; for (let i = 0; i < now.length; i++) selected += now[i] - tile.mask![i]; }
    changed(selected);
  }
  function abandonStroke() {
    const s = stroke.current; if (!s || !pixels.current) return;
    const tiles = [...s.held.values()]; for (const tile of tiles) writeTile(tile, pixels.current, mask.current); stroke.current = null; drawTiles(tiles);
  }
  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerType === 'touch') {
      if (!touches.current.size) { panning.current = false; touchStart.current = { source, picking }; }
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      event.currentTarget.setPointerCapture(event.pointerId);
      if (touches.current.size > 1) {
        // Two fingers move the photo. Take back any mark the first finger made.
        if (!panning.current) { panning.current = true; abandonStroke(); setSource(touchStart.current.source); setPicking(touchStart.current.picking); setCursor(null); }
        return;
      }
    }
    // Ignore right/middle clicks, Mac Control-click and extra pointers.
    if (busy || compare || stroke.current || panning.current || event.button !== 0 || event.ctrlKey) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = point(event); setCursor(p); begin(p, event.pointerId);
  }
  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const touch = touches.current.get(event.pointerId);
    if (touch) touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (panning.current) {
      if (!touch || touches.current.size < 2 || !viewport.current) return;
      const dx = (touch.x - event.clientX) / touches.current.size, dy = (touch.y - event.clientY) / touches.current.size, top = viewport.current.scrollTop;
      viewport.current.scrollLeft += dx; viewport.current.scrollTop += dy;
      const rest = dy - (viewport.current.scrollTop - top); if (Math.abs(rest) >= 1) window.scrollBy(0, rest);
      return;
    }
    if (stroke.current && stroke.current.pointer !== event.pointerId) return;
    const p = point(event); setCursor(p); paint(p);
  }
  function pointerEnd(event: PointerEvent<HTMLCanvasElement>) {
    touches.current.delete(event.pointerId);
    if (stroke.current?.pointer === event.pointerId) finish();
    if (!touches.current.size) panning.current = false;
  }
  function undo(redo = false) {
    if (busy || !pixels.current || stroke.current) return;
    const from = redo ? future.current : past.current, to = redo ? past.current : future.current, item = from.pop();
    if (!item) return;
    const image = pixels.current; to.push({ tiles: item.tiles.map(tile => readTile(tile.key, image, mask.current, { data: !!tile.data, mask: !!tile.mask })), count, version: version.current });
    for (const tile of item.tiles) writeTile(tile, image, mask.current);
    version.current = item.version; drawTiles(item.tiles); setCompare(false); changed(item.count);
  }
  function keyboard(event: KeyboardEvent<HTMLCanvasElement>) {
    if (!pixels.current || busy || compare) return;
    const image = pixels.current, p = cursor || { x: image.width / 2, y: image.height / 2 }, step = (event.shiftKey ? 20 : 5) * scale;
    const directions: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    if (directions[event.key]) { event.preventDefault(); setCursor({ x: Math.max(0, Math.min(image.width - 1, p.x + directions[event.key].x)), y: Math.max(0, Math.min(image.height - 1, p.y + directions[event.key].y)) }); }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); begin(p); finish(); }
  }
  function clearSelection() {
    const image = pixels.current!, tiles = tileKeys(wholePhoto(image), image.width).map(key => readTile(key, image, mask.current, { mask: true })).filter(tile => tile.mask!.includes(1));
    remember(tiles, version.current); mask.current.fill(0); drawTiles(tiles); changed(0);
  }
  function heal() {
    if (!pixels.current || !count || busy) return;
    const image = pixels.current; setBusy(true); setHealing(true); setProgress(0); setError('');
    try {
      const task = new Worker(new URL('./retouch.worker.ts', import.meta.url), { type: 'module' }); worker.current = task;
      const end = () => { task.terminate(); worker.current = null; setHealing(false); setBusy(false); };
      task.onmessage = event => {
        if (worker.current !== task) return;
        if (event.data.error) { setError(event.data.error); end(); }
        else if (event.data.tiles) {
          const tiles: Tile[] = event.data.tiles, held = new Map<number, Tile>(); hold(tiles.map(tile => tile.key), held, { data: true, mask: true });
          for (const tile of tiles) writeTile({ ...tile, mask: new Uint8Array(tile.width * tile.height) }, image, mask.current);
          remember([...held.values()], version.current); edited(); drawTiles([...held.values()]); changed(0); end(); notify('Repair ready. Compare with the original, or undo and try a smaller stroke.'); }
        else setProgress(event.data.progress);
      };
      task.onerror = () => { if (worker.current !== task) return; setError('The repair could not start. Your photo is unchanged. Try a smaller image.'); end(); };
      task.postMessage({ ...image, mask: mask.current });
    } catch { worker.current?.terminate(); worker.current = null; setHealing(false); setBusy(false); setError('Your browser could not start the repair. Try a current browser.'); }
  }
  function cancel() { worker.current?.terminate(); worker.current = null; setHealing(false); setBusy(false); setProgress(0); notify('Repair cancelled. Your photo and selection are unchanged.'); }
  function openExport() {
    if (!photo || !pixels.current || busy || saving || count) return;
    setCompare(false); setExportOpen(true); setError('');
  }
  function outputCanvas(jpeg = false) {
    const image = pixels.current!, c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    c.getContext('2d')!.putImageData(view(image.data, image.width, image.height), 0, 0);
    if (jpeg) { const ctx = c.getContext('2d')!; ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
    return c;
  }
  async function cleanFile(type: string, name: string) {
    const surface = outputCanvas(type === 'jpeg'), blob = await canvasBlob(surface, type, .96); surface.width = surface.height = 1;
    return new File([cleanImageExport(new Uint8Array(await blob.arrayBuffer()))], `${name}-retouched.${type === 'png' ? 'png' : 'jpg'}`, { type: blob.type });
  }
  async function prepare() {
    if (!photo || busy || saving || count) return; setBusy(true); setError('');
    try {
      const file = await cleanFile(format, fileName(photo.name, 'xbieha-retouch'));
      setPrepared({ file, url: URL.createObjectURL(file) });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not prepare the image.'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!prepared) return; const current = version.current; setSaving(true); setError('');
    try {
      const result = desktop ? await saveDesktopFile(prepared.file, prepared.file.name) : await saveRetouchedFile(prepared.file, window as VideoSaveHost, navigator);
      if (result.status === 'saved' || result.status === 'handed-off') safeVersions.current.add(current);
      if (result.status === 'saved') notify('Your image is saved in the folder you chose.');
      else if (result.status === 'cancelled') notify('Save cancelled. Your image is still ready.');
      else if (result.status === 'unavailable') setError('Use Download image, or touch and hold the preview to save it to Photos.');
      else notify('Image handed to your device’s sharing menu.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save. Your image is still ready.'); }
    finally { setSaving(false); }
  }
  async function download() { if (!prepared) return; const current = version.current; if (await downloadBlob(prepared.file, prepared.file.name)) safeVersions.current.add(current); }
  // A full-size PNG can exceed 100 MB, more than project storage and backups can
  // hold. Large photos are kept as high-quality JPEG unless they are transparent.
  function keptFormat() {
    const { width, height, data } = pixels.current!; if (Math.max(width, height) <= HEAL_EDGE) return 'png';
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return 'png';
    return 'jpeg';
  }
  const dataUrl = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Could not keep this photo. Try exporting it instead.')); reader.readAsDataURL(file); });
  // Every kept copy is a new project, so edits made to an earlier copy survive.
  async function retouchedProject(info: PhotoInfo): Promise<Project> {
    const name = `${info.name} · retouched${keptCopies.current ? ` ${keptCopies.current + 1}` : ''}`;
    return { ...createProject('editor'), name, photos: [await loadPhoto(await dataUrl(await cleanFile(keptFormat(), 'project')), name)] };
  }
  async function keep() {
    if (!photo || busy) return; const current = version.current; setBusy(true); setError('');
    try {
      onKeep(await retouchedProject(photo)); keptCopies.current++; safeVersions.current.add(current);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save to your projects.'); }
    finally { setBusy(false); }
  }
  return <section className="retouch-studio" hidden={!active}>
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden onChange={event => { if (event.target.files?.[0]) void open(event.target.files[0]); }}/>
    <header className="retouch-header"><div><button className="icon-button" aria-label="Back to studio" onClick={onBack}><ArrowLeft size={18}/></button><img src="/retouch-icon.svg" alt=""/><div><span className="eyebrow">XBIEHA RETOUCH</span><h1>A little less. <em>A lot lovelier.</em></h1></div></div><button className="secondary-button" disabled={busy || saving} onClick={() => { if (photo && unsavedWork()) setReplaceOpen(true); else input.current?.click(); }}><ImagePlus size={16}/>{photo ? 'Change photo' : 'Choose a photo'}</button></header>
    <div className="retouch-intro"><span><LockKeyhole size={14}/> On your device. No uploads.</span><p>Brush away distracting marks. Fill them with surrounding detail.</p></div>
    {error && <p className="retouch-error" role="alert">{error}</p>}
    {!photo ? <div className="retouch-welcome"><div className="retouch-illustration"><img src="/samples/coast.jpg" alt="A Mediterranean coast"/><span className="retouch-sample-mark">a little distraction</span><span className="retouch-magic"><Sparkles size={32}/></span></div><div><span className="eyebrow">06 / LET THE PHOTO SHINE</span><h2>Keep the moment.<br/><em>Lose the distraction.</em></h2><p>Paint over small distractions to fill them with nearby texture.</p><button className="primary-button" disabled={busy} onClick={() => input.current?.click()}>Choose a photo <ArrowUpRight size={18}/></button><button className="text-link" disabled={busy} onClick={() => void demo().catch(() => setError('The practice photo could not load.'))}>Try a practice photo <Sparkles size={15}/></button><small>JPEG, PNG, WebP or AVIF · up to 35 MB<br/>Photos keep their full size, up to 50 megapixels. Phones and tablets work at up to 16 megapixels. Originals stay untouched.</small></div></div> : <div className="retouch-layout">
      <div className="retouch-work"><div className="retouch-toolbar"><div><button className="icon-button" aria-label="Undo repair or selection" disabled={!past.current.length || busy} onClick={() => undo()}><Undo2 size={18}/></button><button className="icon-button" aria-label="Redo repair or selection" disabled={!future.current.length || busy} onClick={() => undo(true)}><Redo2 size={18}/></button><button className={`quiet-button ${compare ? 'selected' : ''}`} aria-pressed={compare} disabled={busy} onClick={() => setCompare(!compare)}><Eye size={16}/>{compare ? 'Showing original' : 'Compare original'}</button></div><label>Zoom <select aria-label="Photo zoom" value={zoom} onChange={e => setZoom(Number(e.target.value))}><option value={100}>Fit</option><option value={150}>150%</option><option value={200}>200%</option><option value={300}>300%</option></select></label></div>
        <div className="retouch-viewport" ref={viewport}><div className="retouch-photo" style={{ width: `${zoom}%`, aspectRatio: `${photo.width}/${photo.height}` }}><canvas ref={canvas} aria-hidden="true"/><canvas ref={overlay} className={compare ? 'comparing' : undefined} tabIndex={0} role="img" aria-label="Retouch canvas. Use arrow keys to position the brush, Enter to paint. Shift and arrows moves faster." onKeyDown={keyboard} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd} onPointerLeave={() => { if (!stroke.current) setCursor(null); }}/>{cursor && !compare && <span className="retouch-brush" style={{ left: `${cursor.x / photo.width * 100}%`, top: `${cursor.y / photo.height * 100}%`, width: `${brush / photo.width * 100}%`, aspectRatio: '1' }}/>}{source && tool === 'clone' && <span className="retouch-source" style={{ left: `${source.x / photo.width * 100}%`, top: `${source.y / photo.height * 100}%` }}>+</span>}{compare && <span className="retouch-original">ORIGINAL</span>}</div></div>
        <div className="retouch-photo-caption"><span>{photo.name}</span><span>{photo.width} × {photo.height} px{photo.originalWidth !== photo.width || photo.originalHeight !== photo.height ? ' · resized working copy' : ''}</span></div>
        <p className="retouch-tip">{tool === 'clone' ? picking || !source ? 'Click an intact area to choose the texture to copy.' : 'Brush over the mark to copy from your chosen source. Pick a new source for a different area.' : 'Cover the entire mark, including its soft edges. Smaller repairs give better results.'}{zoom > 100 && ' On a touchscreen, drag with two fingers to move around the photo.'}</p>
      </div>
      <aside className="retouch-controls"><span className="eyebrow">01 / REPAIR THE PHOTO</span><h2>Make room for lovely.</h2><div className="retouch-tools">{([{ id: 'heal', label: 'Heal', Icon: Brush }, { id: 'erase', label: 'Unselect', Icon: Eraser }, { id: 'clone', label: 'Clone', Icon: Stamp }] as const).map(({ id, label, Icon }) => <button key={id} aria-pressed={tool === id} disabled={busy || compare} onClick={() => { setTool(id); setPicking(false); }}><Icon size={19}/>{label}</button>)}</div>
        <label className="range-field"><span>Brush size<output>{brush} px</output></span><input aria-label="Repair brush size" type="range" min="6" max={Math.round(200 * scale)} value={brush} disabled={busy} onChange={e => setBrush(Number(e.target.value))}/></label>
        {tool === 'clone' && <button className="secondary-button full" aria-pressed={picking} disabled={busy || compare} onClick={() => setPicking(true)}><Stamp size={16}/>{picking ? 'Click a source on the photo' : 'Choose clone source'}</button>}
        {healing ? <div className="retouch-progress" role="status"><progress max={1} value={progress}/><strong>Filling with nearby detail… {Math.round(progress * 100)}%</strong><button className="secondary-button" onClick={cancel}>Cancel repair</button></div> : <button className="primary-button full" disabled={!count || busy || compare} onClick={heal}><Sparkles size={17}/>Heal painted area</button>}
        <div className="retouch-selection"><span>{count ? `${(count / (photo.width * photo.height) * 100).toFixed(1)}% selected` : 'No area selected'}</span><button disabled={!count || busy} onClick={() => { clearSelection(); }}>Clear selection</button></div><p className="retouch-small">Heal fills with existing image detail. It cannot recover what was originally behind a mark. Use Clone for precise repairs on patterns and edges.</p>
        <div className="retouch-export-controls"><span className="eyebrow">02 / KEEP YOUR CREATION</span><button ref={exportButton} className="primary-button full" disabled={busy || saving || !!count} onClick={openExport}><Download size={17}/>Export clean image</button><button className="secondary-button full" disabled={busy || !!count} onClick={() => void keep()}><FolderPlus size={17}/>Keep in My projects</button><p className="retouch-small">{count ? 'Heal or clear the selection before saving.' : desktop ? 'Keep in My projects saves the repaired copy to your Mac library.' : 'Keep in My projects saves the repaired copy in this browser.'}{scale > 1 && ' Large photos are kept as high-quality JPEG. Export PNG for an exact copy.'} Brush history lasts for this session.</p></div>
      </aside>
    </div>}
    <section className="retouch-details"><div><span className="eyebrow">FILE DETAILS, WITHOUT THE GUESSWORK</span><h2>A fresh file. An honest picture.</h2><p>Exports are rebuilt from the pixels, without copying the source’s EXIF, location, XMP or embedded Content Credentials. Colour information needed to display the image may remain.</p></div><div className="retouch-checks"><div><Check size={18}/><span><strong>Embedded file metadata</strong><small>{!photo ? 'Removed when you export PNG or JPEG.' : !report?.supported ? 'Source metadata inspection unavailable. Fresh export still available.' : report.labels.length ? report.labels.join(' · ') : 'No recognised metadata containers found in the source.'}</small></span></div><div><Eye size={18}/><span><strong>Invisible watermarks</strong><small>Not checked or deliberately removed. A watermark built into the pixels may remain in the exported image.</small></span></div></div></section>
    <p className="retouch-footnote">For images you own or have permission to edit. Review the repaired area before sharing. Keep original files and any attribution or disclosures required for your use.</p>
    {replaceOpen && <div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="Change photo without saving" ref={preview}><button className="icon-button" aria-label="Close dialog" onClick={() => setReplaceOpen(false)}><X size={19}/></button><span className="eyebrow">BEFORE YOU MOVE ON</span><h2>Leave this photo behind?</h2><p className="muted">Your latest retouching has not been saved. Choosing another photo replaces it.</p><div className="modal-actions"><button className="secondary-button" onClick={() => setReplaceOpen(false)}>Keep working</button><button className="primary-button" onClick={() => { setReplaceOpen(false); input.current?.click(); }}>Choose another photo</button></div></div></div>}
    {exportOpen && <div className="modal-backdrop"><div className="modal retouch-export" role="dialog" aria-modal="true" aria-label="Export retouched image" ref={preview}><button className="icon-button" aria-label="Close export" disabled={busy || saving} onClick={() => setExportOpen(false)}><X size={19}/></button><span className="eyebrow">READY FOR ITS NEXT CHAPTER</span><h2>Your photo. Freshly finished.</h2>{prepared ? <><img src={prepared.url} alt="Retouched image ready to save"/><p><Check size={16}/> Fresh {format === 'png' ? 'PNG' : 'JPEG'} · {photo?.width} × {photo?.height} · {(prepared.file.size / 1024 / 1024).toFixed(1)} MB</p><button className="primary-button full" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save image…'}</button><button className="secondary-button full" disabled={saving} onClick={() => void download()}>Download image file</button><button className="text-link" disabled={saving} onClick={() => { setPrepared(null); setError(''); }}>Change format</button><p className="retouch-small">On iPhone, touch and hold the image above and choose Save to Photos. Download saves to Files / Downloads.</p></> : <><p className="muted">A new image file with no source metadata copied across.</p><label className="field-label" htmlFor="retouch-format">Image format</label><select id="retouch-format" disabled={busy} value={format} onChange={e => setFormat(e.target.value)}><option value="png">PNG · lossless, preserves transparency</option><option value="jpeg">JPEG · smaller file, white behind transparency</option></select><button className="primary-button full" disabled={busy} onClick={() => void prepare()}>{busy ? 'Preparing image…' : 'Prepare image'}</button></>}{error && <p role="alert" className="retouch-error">{error}</p>}</div></div>}
  </section>;
}
