// Acrobat XI 풍의 컬러 아이콘 (20×20 SVG)
const PAGE = '<path d="M5 2.5h7l3.5 3.5v11.5H5z" fill="#fff" stroke="#6f7c8e"/><path d="M12 2.5V6h3.5" fill="#e3e8ef" stroke="#6f7c8e"/>';
const svg = (body) => `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  open: svg(`<path d="M1.5 5.5V16h15l2-7.5H5L3 15" fill="#f7d26b" stroke="#b2841c"/><path d="M1.5 15.5V3.5h5l1.5 2h7v3" fill="#f3c242" stroke="#b2841c"/>`),
  new: svg(`${PAGE}<circle cx="14.5" cy="14.5" r="4.2" fill="#3f9b3f" stroke="#2b742b"/><path d="M14.5 12v5M12 14.5h5" stroke="#fff" stroke-width="1.6"/>`),
  save: svg(`<path d="M2.5 2.5h13l2 2v13h-15z" fill="#4a7cc4" stroke="#2c5592"/><rect x="5" y="2.5" width="9" height="5.5" fill="#fff" stroke="#2c5592"/><rect x="11" y="3.5" width="2" height="3.5" fill="#2c5592"/><rect x="5" y="11" width="10" height="6.5" fill="#dfe8f5" stroke="#2c5592"/>`),
  saveAs: svg(`<path d="M2.5 2.5h12l2 2v6h-14z" fill="#4a7cc4" stroke="#2c5592"/><rect x="5" y="2.5" width="8" height="4.5" fill="#fff" stroke="#2c5592"/><path d="M2.5 10.5v7h7" fill="none" stroke="#2c5592"/><path d="M10 18l1-3.5 6.5-6.5 2.5 2.5-6.5 6.5z" fill="#f3c242" stroke="#8a6414"/>`),
  print: svg(`<rect x="5" y="1.5" width="10" height="6" fill="#fff" stroke="#6f7c8e"/><path d="M2.5 7.5h15a1 1 0 0 1 1 1V15h-3v-3h-11v3h-3V8.5a1 1 0 0 1 1-1z" fill="#7d8796" stroke="#566070"/><rect x="5" y="12" width="10" height="6.5" fill="#fff" stroke="#6f7c8e"/><path d="M6.5 14h7M6.5 16.2h5" stroke="#9aa9bd"/><circle cx="15.5" cy="9.7" r=".9" fill="#7fe07f"/>`),
  undo: svg(`<path d="M6 7.5h7a4.5 4.5 0 0 1 0 9H8" fill="none" stroke="#3d6db3" stroke-width="2.2" stroke-linecap="round"/><path d="M7.5 3 2.5 7.5 7.5 12z" fill="#3d6db3"/>`),
  rotL: svg(`${PAGE.replace('M5 2.5', 'M7 5.5').replace('h7l3.5 3.5v11.5H5z', 'h6l3 3v9.5H7z').replace('M12 2.5V6h3.5', 'M13 5.5v3h3')}<path d="M3 10a6 6 0 0 1 9-5.2" fill="none" stroke="#2d8a2d" stroke-width="2"/><path d="M0.5 8.5 3 12l3-3z" fill="#2d8a2d"/>`),
  rotR: svg(`${PAGE.replace('M5 2.5', 'M4 5.5').replace('h7l3.5 3.5v11.5H5z', 'h6l3 3v9.5H4z').replace('M12 2.5V6h3.5', 'M10 5.5v3h3')}<path d="M17 10a6 6 0 0 0-9-5.2" fill="none" stroke="#2d8a2d" stroke-width="2"/><path d="M19.5 8.5 17 12l-3-3z" fill="#2d8a2d"/>`),
  autoRotate: svg(`${PAGE}<text x="10.2" y="14.2" font-size="8" font-weight="bold" font-family="Arial" text-anchor="middle" fill="#c0392b">A</text><path d="M1.5 9a7.5 7.5 0 0 1 6-6.3" fill="none" stroke="#e67e22" stroke-width="1.8"/><path d="M6 0.8l3 2-2.5 2.6z" fill="#e67e22"/><path d="M18.5 11a7.5 7.5 0 0 1-6 6.3" fill="none" stroke="#e67e22" stroke-width="1.8"/><path d="M14 19.2l-3-2 2.5-2.6z" fill="#e67e22"/>`),
  delete: svg(`${PAGE}<circle cx="14.5" cy="14.5" r="4.2" fill="#d9372b" stroke="#a3241b"/><path d="M12.6 12.6l3.8 3.8M16.4 12.6l-3.8 3.8" stroke="#fff" stroke-width="1.6"/>`),
  extract: svg(`${PAGE}<path d="M8 13h6.5" stroke="#2d8a2d" stroke-width="2.4"/><path d="M13.5 9.2 19 13l-5.5 3.8z" fill="#2d8a2d"/>`),
  sendRight: svg(`<rect x="1.5" y="3.5" width="7" height="13" fill="#fff" stroke="#6f7c8e"/><rect x="11.5" y="3.5" width="7" height="13" fill="#fff" stroke="#6f7c8e" stroke-dasharray="2 1.5"/><path d="M5 10h8" stroke="#2d8a2d" stroke-width="2.4"/><path d="M12 6.2 17 10l-5 3.8z" fill="#2d8a2d"/>`),
  sendLeft: svg(`<rect x="11.5" y="3.5" width="7" height="13" fill="#fff" stroke="#6f7c8e"/><rect x="1.5" y="3.5" width="7" height="13" fill="#fff" stroke="#6f7c8e" stroke-dasharray="2 1.5"/><path d="M15 10H7" stroke="#2d8a2d" stroke-width="2.4"/><path d="M8 6.2 3 10l5 3.8z" fill="#2d8a2d"/>`),
  dual: svg(`<rect x="1.5" y="3.5" width="7.5" height="13" fill="#fff" stroke="#3d6db3"/><rect x="11" y="3.5" width="7.5" height="13" fill="#fff" stroke="#3d6db3"/><path d="M3 6.5h4.5M3 8.5h4.5M3 10.5h4.5M12.5 6.5H17M12.5 8.5H17M12.5 10.5H17" stroke="#9aa9bd"/>`),
  prev: svg(`<circle cx="10" cy="10" r="8.5" fill="#8d97a5" stroke="#6b7480"/><path d="M10 5.5 5.5 11h3v3.5h3V11h3z" fill="#fff"/>`),
  next: svg(`<circle cx="10" cy="10" r="8.5" fill="#8d97a5" stroke="#6b7480"/><path d="M10 14.5 5.5 9h3V5.5h3V9h3z" fill="#fff"/>`),
  zoomOut: svg(`<circle cx="10" cy="10" r="8.5" fill="#8d97a5" stroke="#6b7480"/><path d="M5.5 10h9" stroke="#fff" stroke-width="2.4"/>`),
  zoomIn: svg(`<circle cx="10" cy="10" r="8.5" fill="#8d97a5" stroke="#6b7480"/><path d="M5.5 10h9M10 5.5v9" stroke="#fff" stroke-width="2.4"/>`),
  fitWidth: svg(`<rect x="4.5" y="1.5" width="11" height="17" fill="#fff" stroke="#6f7c8e"/><path d="M2 10h16" stroke="#3d6db3" stroke-width="1.6"/><path d="M1 10l3-2.5v5zM19 10l-3-2.5v5z" fill="#3d6db3"/>`),
  fitPage: svg(`<rect x="4.5" y="2.5" width="11" height="15" fill="#fff" stroke="#6f7c8e"/><path d="M2 6V2h4M14 2h4v4M18 14v4h-4M6 18H2v-4" fill="none" stroke="#3d6db3" stroke-width="1.6"/>`),
  viewSingle: svg(`<rect x="4.5" y="2.5" width="11" height="15" fill="#fff" stroke="#6f7c8e"/><path d="M7 6h6M7 8.5h6M7 11h6M7 13.5h4" stroke="#3d6db3"/>`),
  viewContinuous: svg(`<rect x="4.5" y="0.5" width="11" height="8" fill="#fff" stroke="#6f7c8e"/><rect x="4.5" y="11.5" width="11" height="8" fill="#fff" stroke="#6f7c8e"/><path d="M7 3h6M7 5.5h6M7 14h6M7 16.5h6" stroke="#3d6db3"/><path d="M18 4v12" stroke="#2d8a2d" stroke-width="1.4"/><path d="M18 18l-2-3h4z" fill="#2d8a2d"/>`),
  thumbs: svg(`<rect x="1.5" y="2.5" width="17" height="15" fill="#fff" stroke="#6f7c8e"/><rect x="1.5" y="2.5" width="6" height="15" fill="#dfe8f5" stroke="#6f7c8e"/><rect x="3" y="4.5" width="3" height="4" fill="#9aa9bd"/><rect x="3" y="11" width="3" height="4" fill="#9aa9bd"/>`),
  close: svg(`<path d="M5.5 5.5l9 9M14.5 5.5l-9 9" stroke="#7a828d" stroke-width="1.8"/>`),
  crop: svg(`<rect x="5.5" y="5.5" width="9" height="9" fill="#dfe8f5"/><path d="M5 1v14h14" fill="none" stroke="#3d6db3" stroke-width="2.2"/><path d="M1 5h14v14" fill="none" stroke="#566070" stroke-width="2.2"/>`),
  swap: svg(`<rect x="1.5" y="3.5" width="6.5" height="13" fill="#fff" stroke="#3d6db3"/><rect x="12" y="3.5" width="6.5" height="13" fill="#fff" stroke="#3d6db3"/><path d="M6 7.5h8" stroke="#2d8a2d" stroke-width="1.8"/><path d="M13 5l3.2 2.5L13 10z" fill="#2d8a2d"/><path d="M14 12.5H6" stroke="#e67e22" stroke-width="1.8"/><path d="M7 10l-3.2 2.5L7 15z" fill="#e67e22"/>`),
  // 발표: 스크린 + 재생 삼각형
  present: svg(`<rect x="1.5" y="2.5" width="17" height="11" rx="1" fill="#fff" stroke="#566070"/><path d="M8 5.5v5l4.5-2.5z" fill="#d35400"/><path d="M10 13.5v3M6 18h8" stroke="#566070" stroke-width="1.4"/>`),
  // 발표 영역: 쪽 위 점선 상자 + 번호
  regions: svg(`${PAGE}<rect x="6.5" y="8" width="7" height="6" fill="#fde7d2" stroke="#d35400" stroke-dasharray="1.6 1"/><circle cx="6.5" cy="8" r="2.6" fill="#d35400"/><path d="M6 6.8l.9-.5v3.4" stroke="#fff" stroke-width=".9" fill="none"/>`),
  // 정답 효과: 쪽 위 형광펜 줄 + 체크
  answers: svg(`${PAGE}<rect x="6" y="8.5" width="8" height="3.2" fill="#ffd43b" opacity=".85"/><path d="M7 14.5h6" stroke="#9aa9bd"/><circle cx="14.5" cy="14.5" r="4.2" fill="#7048e8" stroke="#5f3dc4"/><path d="M12.5 14.6l1.4 1.4 2.6-2.8" fill="none" stroke="#fff" stroke-width="1.5"/>`),
  // 발표 편집 도구
  tRegion: svg(`<rect x="2.5" y="4.5" width="15" height="11" fill="#fde7d2" stroke="#d35400" stroke-dasharray="2 1.2"/><circle cx="4.5" cy="5.5" r="3" fill="#d35400"/><path d="M4.1 4.4l.8-.4v3" stroke="#fff" stroke-width="1"/>`),
  tCover: svg(`<rect x="2.5" y="5.5" width="15" height="9" rx="1" fill="#fff3bf" stroke="#c79100" stroke-dasharray="2 1.2"/><text x="10" y="13.3" font-size="8.5" font-weight="bold" text-anchor="middle" fill="#c79100" font-family="Arial">?</text>`),
  tMark: svg(`<rect x="1.5" y="6.5" width="17" height="7" rx="1" fill="#ffd43b"/><path d="M4 10h12" stroke="#5f5f5f" stroke-width="1.5"/>`),
  tCircle: svg(`<path d="M5.5 10h9" stroke="#5f5f5f" stroke-width="1.5"/><ellipse cx="10" cy="10" rx="8" ry="5.5" fill="none" stroke="#e03131" stroke-width="1.8" transform="rotate(-6 10 10)"/>`),
  tText: svg(`<path d="M2.5 16.5h15" stroke="#9aa9bd" stroke-width="1.2"/><text x="10" y="14.5" font-size="11" font-weight="bold" text-anchor="middle" fill="#e03131" font-family="Arial">Ab</text>`),
  presentSettings: svg(`<rect x="1.5" y="2.5" width="17" height="11" rx="1" fill="#fff" stroke="#566070"/><rect x="5" y="5" width="7" height="5.5" fill="#222"/><rect x="7" y="6.5" width="3" height="2.5" fill="#fff"/><circle cx="15" cy="15" r="3.4" fill="#7d8796"/><circle cx="15" cy="15" r="1.3" fill="#fff"/>`),
  // 단축키: 키보드
  keyboard: svg(`<rect x="1" y="5" width="18" height="11" rx="1.5" fill="#fff" stroke="#566070"/><path d="M3.5 7.5h1.5M6.5 7.5H8M9.5 7.5H11M12.5 7.5H14M15 7.5h1.5M3.5 10.2h1.5M6.5 10.2H8M9.5 10.2H11M12.5 10.2H14M15 10.2h1.5" stroke="#3d6db3" stroke-width="1.6"/><path d="M6 13h8" stroke="#566070" stroke-width="1.6"/>`),
  copy: svg(`<rect x="2.5" y="2.5" width="10" height="12" fill="#fff" stroke="#6f7c8e"/><rect x="7.5" y="5.5" width="10" height="12" fill="#fff" stroke="#3d6db3"/><path d="M9.5 9h6M9.5 11.5h6M9.5 14h4" stroke="#9aa9bd"/>`),
  selectAll: svg(`<rect x="2.5" y="2.5" width="15" height="15" fill="none" stroke="#3d6db3" stroke-dasharray="2 1.5"/><path d="M6 10l3 3 5-6" fill="none" stroke="#2d8a2d" stroke-width="2"/>`),
};

/** data-icon 이 달린 요소에 아이콘을 채운다. 글자 라벨은 그 뒤에 둔다 */
export function applyIcons(root) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const label = el.dataset.label ? `<span class="lbl">${el.dataset.label}</span>` : '';
    el.innerHTML = `${ICONS[el.dataset.icon] || ''}${label}`;
  });
}
