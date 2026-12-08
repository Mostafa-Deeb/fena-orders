import type { ComponentType, SVGProps } from 'react';
import { HeadphonesIcon, LampIcon, MonitorIcon, SofaIcon, TableIcon } from './icons';

/**
 * The provided product data has no images, so each product gets a tile: a gradient by category and a glyph
 * that fits the product. Purely decorative.
 */
const GLYPHS: [RegExp, ComponentType<SVGProps<SVGSVGElement>>][] = [
  [/headphone|audio|speaker/i, HeadphonesIcon],
  [/monitor|screen|display|tv/i, MonitorIcon],
  [/lamp|light/i, LampIcon],
  [/table|desk/i, TableIcon],
  [/chair|sofa|armchair|couch/i, SofaIcon],
];

interface ArtProduct {
  name: string;
  category: string | null;
}

function glyphFor(product: ArtProduct) {
  const match = GLYPHS.find(([pattern]) => pattern.test(product.name));
  if (match) return match[1];
  return product.category === 'electronics' ? MonitorIcon : product.category === 'furniture' ? SofaIcon : LampIcon;
}

export function ProductArt({ product, size = 'large' }: { product: ArtProduct; size?: 'large' | 'small' }) {
  const Glyph = glyphFor(product);
  return (
    <div className={`art art-${product.category ?? 'other'} art-${size}`} aria-hidden="true">
      <Glyph />
    </div>
  );
}
