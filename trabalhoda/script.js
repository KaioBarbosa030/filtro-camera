/* Filtro Câmera — script.js */

const MODELS_URL = '../midias-meme/face-api.js/weights';
let modoFaceAPI = false;
let landmarks = null;

// FIX #5: flag de cancelamento do loop de detecção
let detectandoAtivo = false;

// Inicializar face-api.js
(async () => {
  if (typeof faceapi === 'undefined') return;
  try {
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODELS_URL),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODELS_URL),
    ]);
    modoFaceAPI = true;
    console.log('✅ face-api.js carregado — stickers no rosto real!');
    const sub = document.querySelector('.header-sub');
    if (sub) sub.textContent = '🤖 Stickers inteligentes · Filtros ao vivo · Capturas';
  } catch (e) {
    console.warn('face-api.js não disponível, stickers em posição fixa');
  }
})();

const video  = document.getElementById('video');
const canvas = document.getElementById('canvas-filtro');
const ctx    = canvas.getContext('2d');

let stream = null, cameraAtiva = false, animId = null;
let filtroAtual = 'normal';
let stickersAtivos = new Set();
let ajustes = { brilho: 100, contraste: 100, saturacao: 100 };
let totalFotos = 0;

// FIX #6: limite máximo de fotos na galeria
const MAX_FOTOS = 20;

// ── Toggle câmera ─────────────────────────────────────────────
async function toggleCamera() {
  if (!cameraAtiva) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
      video.srcObject = stream;

      // Aguardar metadados antes de tentar play — evita race condition
      // onde loadedmetadata já disparou antes do listener ser registrado
      await new Promise((resolve) => {
        if (video.readyState >= 1) {
          // Metadados já disponíveis (evento já disparou)
          resolve();
        } else {
          video.addEventListener('loadedmetadata', resolve, { once: true });
        }
      });

      await video.play();
      cameraAtiva = true;

      // Neste ponto videoWidth/videoHeight já estão garantidos
      canvas.width  = video.videoWidth  || 1280;
      canvas.height = video.videoHeight || 720;

      iniciarLoop();
      if (modoFaceAPI) iniciarDeteccao();

      document.getElementById('btn-camera').textContent = '🔴 Parar Câmera';
      document.getElementById('btn-camera').classList.add('parar');
      document.getElementById('btn-foto').disabled = false;
      document.getElementById('cam-placeholder').style.display = 'none';
    } catch (e) {
      alert('Não foi possível acessar a câmera.\nVerifique as permissões do navegador.');
    }
  } else {
    pararCamera();
  }
}

function pararCamera() {
  // FIX #5: sinalizar para o loop de detecção parar
  detectandoAtivo = false;
  landmarks = null;

  if (stream) stream.getTracks().forEach(t => t.stop());
  video.srcObject = null;
  cameraAtiva = false;
  cancelAnimationFrame(animId);

  // FIX #7: limpar canvas com save/restore balanceado
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.restore();

  document.getElementById('btn-camera').textContent = '📷 Ativar Câmera';
  document.getElementById('btn-camera').classList.remove('parar');
  document.getElementById('btn-foto').disabled = true;
  document.getElementById('cam-placeholder').style.display = 'flex';
}

// ── Loop de renderização ──────────────────────────────────────
function iniciarLoop() {
  function loop() {
    if (!cameraAtiva) return;
    renderizar();
    animId = requestAnimationFrame(loop);
  }
  loop();
}

// FIX #2: renderizar com ctx.filter configurado ANTES do drawImage
function renderizar() {
  if (video.readyState < 2) return;

  const w = canvas.width, h = canvas.height;

  // FIX #7: save/restore garantido no nível mais externo
  ctx.save();

  // Calcular string de filtro CSS com base nos ajustes e no filtro selecionado
  const b = ajustes.brilho / 100;
  const c = ajustes.contraste / 100;
  const s = ajustes.saturacao / 100;
  const base = `brightness(${b}) contrast(${c}) saturate(${s})`;

  let cssFilter;
  switch (filtroAtual) {
    case 'pb':        cssFilter = base + ' grayscale(1)'; break;
    case 'sepia':     cssFilter = base + ' sepia(0.85)'; break;
    case 'invertido': cssFilter = base + ' invert(1)'; break;
    case 'brilho':    cssFilter = `brightness(${b * 1.9}) contrast(${c}) saturate(${s * 1.2})`; break;
    case 'escuro':    cssFilter = `brightness(${b * 0.35}) contrast(${c * 1.4}) saturate(${s})`; break;
    case 'vermelho':  cssFilter = base + ' sepia(1) saturate(6) hue-rotate(330deg)'; break;
    case 'verde':     cssFilter = base + ' sepia(1) saturate(5) hue-rotate(90deg)'; break;
    case 'azul':      cssFilter = base + ' sepia(1) saturate(6) hue-rotate(200deg)'; break;
    case 'roxo':      cssFilter = base + ' sepia(1) saturate(5) hue-rotate(260deg)'; break;
    default:          cssFilter = base; // normal, espelho, pixelado
  }

  // FIX #2: filtro aplicado ANTES do drawImage — afeta o próximo desenho
  ctx.filter = cssFilter;

  // Desenhar vídeo espelhado horizontalmente (efeito câmera frontal)
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, w, h);

  // Resetar transformação e filtro antes dos efeitos de pós-processamento
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';

  ctx.restore();

  // Efeitos especiais por pixel (operam sobre o canvas já desenhado)
  if (filtroAtual === 'pixelado') aplicarPixelado();
  if (filtroAtual === 'espelho')  aplicarEspelho();

  // Stickers por cima (sem filtro, sem transformação acumulada)
  aplicarStickers();
}

// ── Efeito pixelado ───────────────────────────────────────────
function aplicarPixelado() {
  const size = 14;
  const w = canvas.width, h = canvas.height;

  // FIX #7: save/restore próprio
  ctx.save();
  ctx.imageSmoothingEnabled = false;

  const tmp = document.createElement('canvas');
  tmp.width  = Math.ceil(w / size);
  tmp.height = Math.ceil(h / size);
  tmp.getContext('2d').drawImage(canvas, 0, 0, tmp.width, tmp.height);
  ctx.drawImage(tmp, 0, 0, w, h);

  ctx.restore();
}

// FIX #3: aplicarEspelho síncrono sem toDataURL
function aplicarEspelho() {
  const w = canvas.width, h = canvas.height;
  const halfW = Math.floor(w / 2);

  // Capturar a metade esquerda (já espelhada) num canvas temporário síncrono
  const tmp = document.createElement('canvas');
  tmp.width  = halfW;
  tmp.height = h;
  tmp.getContext('2d').drawImage(canvas, 0, 0, halfW, h, 0, 0, halfW, h);

  // FIX #7: save/restore próprio
  ctx.save();

  // Desenhar a metade direita como reflexo da esquerda
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(tmp, 0, 0, halfW, h, 0, 0, halfW, h);

  ctx.restore();
}

// ── Loop de detecção de landmarks ─────────────────────────────
// FIX #5: controle via flag detectandoAtivo em vez de depender só de cameraAtiva
function iniciarDeteccao() {
  detectandoAtivo = true;
  detectarLandmarks();
}

async function detectarLandmarks() {
  // Verificar flag logo no início, antes de qualquer operação assíncrona
  if (!detectandoAtivo || !modoFaceAPI || typeof faceapi === 'undefined') return;

  try {
    // FIX #4: detectar no vídeo original, não no canvas espelhado
    // Assim as coordenadas retornadas são do espaço não-espelhado
    // e aplicamos mirrorX para mapear ao canvas espelhado
    const det = await faceapi
      .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320 }))
      .withFaceLandmarks(true);
    landmarks = det ? det.landmarks : null;
  } catch (e) {
    landmarks = null;
  }

  // Verificar novamente após await — câmera pode ter parado enquanto detectava
  if (detectandoAtivo) setTimeout(detectarLandmarks, 200);
}

// ── Stickers ──────────────────────────────────────────────────
function aplicarStickers() {
  if (stickersAtivos.size === 0) return;

  const w = canvas.width, h = canvas.height;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const emojis = {
    oculos: '🕶️', chapeu: '🎩', coroa: '👑',
    arcoiris: '🌈', fogo: '🔥', estrelas: '⭐',
  };

  if (modoFaceAPI && landmarks) {
    const pts = landmarks.positions;
    // Detectamos no vídeo original — mirrorX mapeia ao canvas espelhado
    const mirrorX = x => w - x;
    const avg = arr => arr.reduce((s, v) => s + v, 0) / arr.length;

    // ── Olhos ───────────────────────────────────────────────────
    // Olho esquerdo: landmarks 36–41 | Olho direito: 42–47
    const olhoEsqCX = mirrorX(avg(pts.slice(36, 42).map(p => p.x)));
    const olhoEsqCY = avg(pts.slice(36, 42).map(p => p.y));
    const olhoDirCX = mirrorX(avg(pts.slice(42, 48).map(p => p.x)));
    const olhoDirCY = avg(pts.slice(42, 48).map(p => p.y));

    // Centro entre os dois olhos
    const olhosCX = (olhoEsqCX + olhoDirCX) / 2;
    const olhosCY = (olhoEsqCY + olhoDirCY) / 2;

    // ── Tamanho dinâmico baseado na largura real do rosto ───────
    // pts[0] = bochecha esquerda, pts[16] = bochecha direita
    const larguraRosto = Math.abs(pts[16].x - pts[0].x);

    const tamanhoOculos = larguraRosto * 0.90;  // cobre os dois olhos com folga
    const tamanhoCapelo = larguraRosto * 1.15;  // chapéu/coroa ligeiramente mais largos
    const tamanhoOutros = larguraRosto * 0.72;

    // ── Topo da cabeça ──────────────────────────────────────────
    // Sobrancelhas: pts 17–21 (esq) e 22–26 (dir)
    const sobrancelhaY = avg([...pts.slice(17, 22), ...pts.slice(22, 27)].map(p => p.y));
    // Queixo: pt 8. A distância sobrancelha→queixo espelhada para cima = topo do crânio
    const distSobrancelhaQueixo = pts[8].y - sobrancelhaY;
    const topoY = sobrancelhaY - distSobrancelhaQueixo * 0.60;
    const topoX = mirrorX(avg([pts[0].x, pts[16].x])); // centro horizontal do rosto

    // ── Boca ────────────────────────────────────────────────────
    const bocaX = mirrorX(avg(pts.slice(48, 68).map(p => p.x)));
    const bocaY = avg(pts.slice(48, 68).map(p => p.y));

    // ── Configuração por sticker ────────────────────────────────
    const stickersConfig = {
      // Óculos: centro exato entre os dois olhos, tamanho proporcional ao rosto
      oculos: { x: olhosCX, y: olhosCY, size: tamanhoOculos },

      // Chapéu: assentado sobre o topo da cabeça
      chapeu: { x: topoX, y: topoY, size: tamanhoCapelo },

      // Coroa: levemente mais acima que o chapéu (mais rente ao crânio)
      coroa:  { x: topoX, y: topoY - tamanhoCapelo * 0.08, size: tamanhoCapelo },

      // Arco-íris: canto superior do rosto
      arcoiris: { x: topoX + larguraRosto * 0.55, y: topoY + tamanhoOutros * 0.1, size: tamanhoOutros },

      // Fogo: na boca
      fogo: { x: bocaX, y: bocaY + tamanhoOutros * 0.1, size: tamanhoOutros },

      // Estrelas: ao lado do olho esquerdo (direita no espelho)
      estrelas: { x: olhoDirCX - tamanhoOutros * 0.85, y: olhoEsqCY - tamanhoOutros * 0.3, size: tamanhoOutros },
    };

    stickersAtivos.forEach(s => {
      const cfg = stickersConfig[s];
      if (!cfg) return;
      ctx.font = `${cfg.size}px serif`;
      ctx.fillText(emojis[s], cfg.x, cfg.y);
    });

  } else {
    // Fallback sem face-api: posições fixas proporcionais à tela
    const tamanho = Math.min(w, h) * 0.22;
    const cx = w / 2;
    ctx.font = `${tamanho}px serif`;

    const posicoes = {
      oculos:   [cx,           h * 0.40],
      chapeu:   [cx,           h * 0.13],
      coroa:    [cx,           h * 0.10],
      arcoiris: [cx + w * 0.3, h * 0.22],
      fogo:     [cx,           h * 0.55],
      estrelas: [cx + w * 0.3, h * 0.20],
    };

    stickersAtivos.forEach(s => {
      if (posicoes[s]) ctx.fillText(emojis[s], posicoes[s][0], posicoes[s][1]);
    });
  }

  ctx.restore();
}

// ── Seleção de filtro ─────────────────────────────────────────
// FIX #1: renomeado de aplicarFiltro → selecionarFiltro
// (chamado pelos botões no HTML via onclick="selecionarFiltro(...)")
function selecionarFiltro(filtro, el) {
  filtroAtual = filtro;
  document.querySelectorAll('.filtro-btn').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
}

// ── Toggle sticker ────────────────────────────────────────────
function toggleSticker(nome, btn) {
  if (stickersAtivos.has(nome)) {
    stickersAtivos.delete(nome);
    btn.classList.remove('ativo');
  } else {
    stickersAtivos.add(nome);
    btn.classList.add('ativo');
  }
}

// ── Ajustes de slider ─────────────────────────────────────────
function ajustar() {
  ajustes.brilho    = document.getElementById('slider-brilho').value;
  ajustes.contraste = document.getElementById('slider-contraste').value;
  ajustes.saturacao = document.getElementById('slider-saturacao').value;
  document.getElementById('val-brilho').textContent    = ajustes.brilho + '%';
  document.getElementById('val-contraste').textContent = ajustes.contraste + '%';
  document.getElementById('val-saturacao').textContent = ajustes.saturacao + '%';
}

// ── Tirar foto ────────────────────────────────────────────────
function tirarFoto() {
  if (!cameraAtiva) return;

  const snap = document.createElement('canvas');
  snap.width  = canvas.width;
  snap.height = canvas.height;
  snap.getContext('2d').drawImage(canvas, 0, 0);

  const galeria = document.getElementById('galeria-fotos');

  // FIX #6: remover foto mais antiga se atingiu o limite
  if (totalFotos >= MAX_FOTOS) {
    const oldest = galeria.lastElementChild;
    if (oldest) {
      // Liberar ObjectURL ou DataURL da imagem antes de remover
      const oldImg = oldest.querySelector('img');
      if (oldImg) oldImg.src = '';
      galeria.removeChild(oldest);
      totalFotos--;
    }
  }

  totalFotos++;
  document.getElementById('galeria-count').textContent = totalFotos;
  document.getElementById('galeria-section').style.display = 'block';

  const item = document.createElement('div');
  item.className = 'foto-item';

  const img = document.createElement('img');
  img.src = snap.toDataURL('image/jpeg', 0.92);

  const badge = document.createElement('div');
  badge.className = 'foto-filtro-badge';
  badge.textContent = filtroAtual;

  const btnDl = document.createElement('button');
  btnDl.className = 'btn-dl';
  btnDl.textContent = '⬇';
  btnDl.onclick = () => {
    const a = document.createElement('a');
    a.href = img.src;
    a.download = `snap-${filtroAtual}-${Date.now()}.jpg`;
    a.click();
  };

  item.appendChild(img);
  item.appendChild(badge);
  item.appendChild(btnDl);
  galeria.insertBefore(item, galeria.firstChild);

  // Flash de captura
  canvas.style.transition = 'opacity .08s';
  canvas.style.opacity = '0.2';
  setTimeout(() => { canvas.style.opacity = '1'; }, 120);
}
