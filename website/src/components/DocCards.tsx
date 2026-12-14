import React from 'react';
import Link from '@docusaurus/Link';
import {
  useActiveVersion,
  useLatestVersion,
} from '@docusaurus/plugin-content-docs/client';
import styles from './DocCards.module.css';

export interface CardGridProps {
  children: React.ReactNode;
  columns?: 2 | 3;
}

export function CardGrid({
  children,
  columns = 2,
}: CardGridProps): React.JSX.Element {
  return (
    <div
      className={`${styles.grid} ${
        columns === 3 ? styles.gridThree : styles.gridTwo
      }`}
    >
      {children}
    </div>
  );
}

export interface DocCardProps {
  title: string;
  description: string;
  to?: string;
  docId?: string;
  badge?: string;
}

export function DocCard({
  title,
  description,
  to,
  docId,
  badge,
}: DocCardProps): React.JSX.Element {
  const activeVersion = useActiveVersion(undefined);
  const latestVersion = useLatestVersion(undefined);
  const targetVersion = activeVersion ?? latestVersion;
  const resolvedDoc = docId
    ? targetVersion.docs.find((doc) => doc.id === docId)
    : undefined;
  const href = resolvedDoc?.path ?? to ?? '/';

  return (
    <Link className={styles.card} to={href}>
      <div className={styles.cardHeader}>
        <span className={styles.cardTitle}>{title}</span>
        {badge ? <span className={styles.badge}>{badge}</span> : null}
      </div>
      <p className={styles.cardDescription}>{description}</p>
      <span className={styles.cardArrow} aria-hidden="true">
        Read guide →
      </span>
    </Link>
  );
}
