import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { loadJson, removeKey, saveJson } from '../lib/storage';

/**
 * The email of the latest order placed on this device, remembered so "My orders" shows that customer's orders
 * (unpaid and expired ones included) after a refresh or a later visit, and checkout is pre-filled. A newer
 * order with another email replaces it. There is no login (out of scope): this is a convenience, not proof of
 * identity. "Not you?" forgets it.
 */
interface CustomerContextValue {
  email: string | null;
  remember: (email: string) => void;
  forget: () => void;
}

const KEY = 'customerEmail';
const CustomerContext = createContext<CustomerContextValue | null>(null);

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState<string | null>(() => {
    const saved = loadJson<unknown>(KEY, null);
    return typeof saved === 'string' && saved.includes('@') ? saved : null;
  });
  useEffect(() => {
    if (email) saveJson(KEY, email);
    else removeKey(KEY);
  }, [email]);

  return (
    <CustomerContext.Provider
      value={{ email, remember: (e) => setEmail(e.trim().toLowerCase()), forget: () => setEmail(null) }}
    >
      {children}
    </CustomerContext.Provider>
  );
}

export function useCustomer() {
  const ctx = useContext(CustomerContext);
  if (!ctx) throw new Error('useCustomer must be used inside CustomerProvider');
  return ctx;
}
