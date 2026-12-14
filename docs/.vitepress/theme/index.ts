import { h } from 'vue';
import DefaultTheme from 'vitepress/theme';
import HeroCode from './HeroCode.vue';
import './custom.css';

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      'home-hero-info-after': () =>
        h(HeroCode, { class: 'll-hero-code-mobile' }),
      'home-hero-image': () => h(HeroCode, { class: 'll-hero-code-desktop' }),
    }),
};
