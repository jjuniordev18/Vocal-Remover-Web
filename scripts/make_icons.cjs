/* Gera os ícones do PWA a partir do icon-src.png usando sharp. */
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const SRC = '/home/z/my-project/public/icon-src.png';
const OUT = '/home/z/my-project/public/icons';

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const jobs = [
    { size: 512, name: 'icon-512.png' },
    { size: 192, name: 'icon-192.png' },
    { size: 180, name: 'apple-touch-icon.png' },
    // maskable: ícone com padding (conteúdo a 80% dentro da área segura)
    { size: 512, name: 'maskable-512.png', pad: true },
  ];
  for (const j of jobs) {
    if (j.pad) {
      // fundo sólido + imagem reduzida (zona segura para máscaras Android)
      const inner = Math.round(512 * 0.72);
      const buf = await sharp(SRC).resize(inner, inner).png().toBuffer();
      await sharp({
        create: { width: 512, height: 512, channels: 4, background: '#171821' },
      })
        .composite([{ input: buf, gravity: 'center' }])
        .png()
        .toFile(path.join(OUT, j.name));
    } else {
      await sharp(SRC).resize(j.size, j.size).png().toFile(path.join(OUT, j.name));
    }
    const kb = (fs.statSync(path.join(OUT, j.name)).size / 1024).toFixed(0);
    console.log(`${j.name} ok (${kb} KB)`);
  }
}

main().catch((e) => {
  console.error('FALHOU:', e.message);
  process.exit(1);
});
