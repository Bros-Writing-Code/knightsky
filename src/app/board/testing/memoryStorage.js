// A test stand-in for localStorage or sessionStorage, shared by the app's tests.

/**
 * An in-memory storage with the two methods the app uses.
 * @returns {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }}
 */
export function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}
