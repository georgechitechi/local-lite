import React from 'react';
import Link from '@docusaurus/Link';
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
  to: string;
  badge?: string;
}

export function DocCard({
  title,
  description,
  to,
  badge,
}: DocCardProps): React.JSX.Element {
  return (
    <Link className={styles.card} to={to}>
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
