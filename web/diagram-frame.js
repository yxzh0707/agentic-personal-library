// This script and the local Mermaid bundle run only in the sandboxed frame.
// Return image pixels, never executable SVG, model input or links to the app.
async function drawDiagram(code, dark) {
  if (!globalThis.mermaid) return { error: '未安装本地图表组件，请在项目中运行 npm ci。' };
  if (code.length > 24000 || code.split(/\n/).length > 500)
    return { error: '图表较大，请分成几张图再预览。' };
  if (/%%\s*\{|^\s*---(?:\r?\n|$)|^\s*(?:click|link|links|href)\s+|(?:url|image)\s*\(|@import/im.test(code))
    return { error: '含交互链接、外部资源或自定义配置，仅展示源码。' };
  if (/^\s*(?:mindmap|architecture-beta)\b/m.test(code)) return { error: '轻量渲染器暂不支持这种图表。' };
  const bg = dark ? '#101113' : '#ffffff';
  const paper = dark ? '#1d2024' : '#f6f7f9';
  const ink = dark ? '#f5f6f8' : '#17191e';
  const edge = dark ? '#989fa9' : '#686e76';
  const fontFamily = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    darkMode: dark,
    fontFamily,
    maxTextSize: 24000,
    maxEdges: 300,
    htmlLabels: false,
    flowchart: { htmlLabels: false, useMaxWidth: false, curve: 'basis' },
    themeVariables: {
      darkMode: dark,
      background: bg,
      mainBkg: paper,
      primaryColor: paper,
      primaryBorderColor: edge,
      primaryTextColor: ink,
      secondaryColor: bg,
      secondaryBorderColor: edge,
      secondaryTextColor: ink,
      tertiaryColor: bg,
      tertiaryTextColor: ink,
      tertiaryBorderColor: edge,
      textColor: ink,
      lineColor: edge,
      edgeLabelBackground: bg,
      clusterBkg: paper,
      clusterBorder: edge,
      actorBkg: paper,
      actorBorder: edge,
      actorTextColor: ink,
      signalColor: edge,
      signalTextColor: ink,
      labelBoxBkgColor: paper,
      labelBoxBorderColor: edge,
      labelTextColor: ink,
      fontFamily,
    },
  });
  const { svg } = await mermaid.render('localChart', code);
  const image = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  if (image.localName !== 'svg' || image.querySelector('foreignObject,script,iframe,image'))
    return { error: '这张图包含无法安全输出为图片的内容。' };
  const [, , w, h] = (image.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (!(w > 0 && h > 0 && w < 50000 && h < 50000)) return { error: '无法确定图表尺寸。' };
  const scale = Math.min(3, 4800 / w, 4800 / h, Math.sqrt(10000000 / (w * h)));
  const width = Math.ceil(w * scale),
    height = Math.ceil(h * scale);
  image.setAttribute('width', String(width));
  image.setAttribute('height', String(height));
  image.removeAttribute('style');
  const img = new Image();
  img.src =
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(image));
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return { png: canvas.toDataURL('image/png'), width: Math.ceil(w), height: Math.ceil(h) };
}
addEventListener('message', async ({ source, data, ports }) => {
  if (source !== parent || !ports[0] || typeof data?.code !== 'string') return;
  try {
    ports[0].postMessage(await drawDiagram(data.code, !!data.dark));
  } catch {
    ports[0].postMessage({ error: '无法绘制，请检查 Mermaid 语法。' });
  } finally {
    ports[0].close();
  }
});
