export const patterns = ['stripe', 'sun', 'cross', 'mountain', 'diamond', 'chevron'];
export const validFlag = flag => Boolean(flag && patterns.includes(flag.pattern) &&
  [flag.base, flag.accent].every(color => typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)) &&
  flag.base.toLowerCase() !== flag.accent.toLowerCase());
