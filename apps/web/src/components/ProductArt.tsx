import type { ComponentType, SVGProps } from 'react';
import {
  BlanketIcon, BookshelfIcon, CandleIcon, ChairIcon, HeadphonesIcon, KeyboardIcon, LampIcon, MonitorIcon, SofaIcon,
  SpeakerIcon, TableIcon, VaseIcon,
} from './icons';

/**
 * The provided product data has no images, so each product gets a "studio shot": a soft backdrop tinted by
 * category and a line drawing that fits the product. Purely decorative.
 */
const GLYPHS: [RegExp, ComponentType<SVGProps<SVGSVGElement>>][] = [
  [/headphone|earbud/i, HeadphonesIcon],
  [/speaker|audio/i, SpeakerIcon],
  [/keyboard/i, KeyboardIcon],
  [/monitor|screen|display|tv/i, MonitorIcon],
  [/lamp|light/i, LampIcon],
  [/candle/i, CandleIcon],
  [/vase/i, VaseIcon],
  [/blanket|throw/i, BlanketIcon],
  [/bookshelf|shelf|shelves/i, BookshelfIcon],
  [/armchair|sofa|couch/i, SofaIcon],
  [/chair|stool/i, ChairIcon],
  [/table|desk/i, TableIcon],
];

interface ArtProduct {
  name: string;
  category: string | null;
}

function glyphFor(product: ArtProduct) {
  const match = GLYPHS.find(([pattern]) => pattern.test(product.name));
  if (match) return match[1];
  return product.category === 'electronics' ? MonitorIcon : product.category === 'furniture' ? SofaIcon : VaseIcon;
}

export function ProductArt({ product, size = 'large' }: { product: ArtProduct; size?: 'large' | 'small' | 'hero' }) {
  const Glyph = glyphFor(product);
  return (
    <div className={`art art-${product.category ?? 'other'} art-${size}`} aria-hidden="true">
      <Glyph className="art-glyph" />
    </div>
  );
}
