const SVG_NS = 'http://www.w3.org/2000/svg';

/** Témoin d'état dessiné en un seul SVG (nuage, ou cercle + coche ou flèche sur une même grille) :
 *  un cercle en bordure CSS et une icône Lucide posée dedans ne tombaient jamais
 *  exactement au centre sur iOS. */
export function statusDot(kind: 'offline' | 'partial' | 'online' | 'local'): SVGSVGElement {
  const svg = activeDocument.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'gdrive-fod-dot');
  svg.dataset.state = kind;
  if (kind === 'online') {
    // seulement sur le drive : un nuage, pas un cercle barré (qui se lisait comme une erreur)
    const cloud = activeDocument.createElementNS(SVG_NS, 'path');
    cloud.setAttribute('d', 'M4.6 12.2h6.9a2.9 2.9 0 0 0 .3-5.8A3.9 3.9 0 0 0 4.4 7.3a2.45 2.45 0 0 0 .2 4.9z');
    svg.appendChild(cloud);
    return svg;
  }
  const circle = activeDocument.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '8');
  circle.setAttribute('cy', '8');
  circle.setAttribute('r', '6.75');
  svg.appendChild(circle);
  const mark = activeDocument.createElementNS(SVG_NS, 'path');
  mark.setAttribute('d', kind === 'local' ? 'M8 11V5.2M5.6 7.6 8 5.2l2.4 2.4' : 'M4.9 8.3 7 10.4 11.1 6');
  svg.appendChild(mark);
  return svg;
}
