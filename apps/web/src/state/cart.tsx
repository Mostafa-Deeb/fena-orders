import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CartLine } from '../api';
import { loadJson, saveJson } from '../lib/storage';

/** The cart is only product ids and quantities. Prices always come from the API (products list, then the quote). */
interface CartContextValue {
  lines: CartLine[];
  count: number;
  quantityOf: (productId: string) => number;
  add: (productId: string, quantity: number) => void;
  setQuantity: (productId: string, quantity: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
  /** The slide-in cart drawer (opened after adding an item, or from the header). */
  drawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(() => loadJson<CartLine[]>('cart', []));
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    saveJson('cart', lines);
  }, [lines]);

  const value = useMemo<CartContextValue>(() => {
    const setQuantity = (productId: string, quantity: number) =>
      setLines((prev) =>
        quantity <= 0
          ? prev.filter((l) => l.productId !== productId)
          : prev.some((l) => l.productId === productId)
            ? prev.map((l) => (l.productId === productId ? { ...l, quantity } : l))
            : [...prev, { productId, quantity }],
      );
    return {
      lines,
      count: lines.reduce((sum, l) => sum + l.quantity, 0),
      quantityOf: (productId) => lines.find((l) => l.productId === productId)?.quantity ?? 0,
      add: (productId, quantity) =>
        setLines((prev) =>
          prev.some((l) => l.productId === productId)
            ? prev.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + quantity } : l))
            : [...prev, { productId, quantity }],
        ),
      setQuantity,
      remove: (productId) => setQuantity(productId, 0),
      clear: () => setLines([]),
      drawerOpen,
      openDrawer: () => setDrawerOpen(true),
      closeDrawer: () => setDrawerOpen(false),
    };
  }, [lines, drawerOpen]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
