import path from 'node:path';
import type { APIRoute } from 'astro';
import sharp, { type OverlayOptions } from 'sharp';
import { PAGES } from '../../lib/data';

const W = 1200;
const H = 630;
const asset = (p: string) => path.join(process.cwd(), 'src/assets', p);
const shade = Buffer.from(`<svg width="${W}" height="${H}"><defs><linearGradient id="g"><stop offset="0" stop-color="#0a0f08" stop-opacity=".88"/><stop offset=".45" stop-color="#0a0f08" stop-opacity=".4"/><stop offset=".7" stop-color="#0a0f08" stop-opacity="0"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><rect y="${H - 18}" width="100%" height="18" fill="#8fd94f"/></svg>`);

export const getStaticPaths = () => ['home', ...PAGES.map((p) => p.key)].map((page) => ({ params: { page } }));

export const GET: APIRoute = async ({ params }) => {
  const home = params.page === 'home';
  const logo = await sharp(asset('titles/cyanidex.webp')).resize({ width: home ? 660 : 420 }).toBuffer();
  const layers: OverlayOptions[] = [{ input: shade }, { input: logo, left: 64, top: home ? 236 : 150 }];
  if (!home) layers.push({ input: await sharp(asset(`titles/${params.page}.webp`)).resize({ height: 170 }).toBuffer(), left: 64, top: 300 });
  const jpg = await sharp(asset('hero.jpg')).resize(W, H, { fit: 'cover', position: 'left' }).composite(layers).jpeg({ quality: 86 }).toBuffer();
  return new Response(new Uint8Array(jpg), { headers: { 'Content-Type': 'image/jpeg' } });
};
