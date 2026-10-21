import styles from './themes.module.css';

/** A card drawn with the given token values, as an overlay would get them. */
export function ThemeSample({ values }: { readonly values: Readonly<Record<string, string>> }) {
  const style: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) style[`--theme-${name}`] = value;
  return (
    <div className={styles.sample} style={style} data-testid="theme-sample">
      <div className={styles.sampleCard}>
        <span className={styles.sampleLabel}>hydrate</span>
        <span className={styles.sampleValue}>12</span>
        <span className={styles.sampleAccent}>Accent</span>
      </div>
      <p className={styles.sampleBody}>Body text in the theme&apos;s body font.</p>
    </div>
  );
}
