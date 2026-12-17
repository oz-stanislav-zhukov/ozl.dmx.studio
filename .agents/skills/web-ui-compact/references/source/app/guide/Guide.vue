<template>
  <section
    class="oz-guide"
    :lang="locale"
    :class="{ 'oz-guide--nav-open': navOpen }"
    :inert="zoom ? true : undefined"
    @click.capture="handleGuideClick"
  >
    <header class="oz-guide-mobile-bar">
      <button
        type="button"
        :aria-expanded="navOpen"
        aria-controls="oz-guide-navigation"
        @click="navOpen = !navOpen"
      >
        <i class="bi bi-list" aria-hidden="true"></i>
        {{ ui('Разделы руководства', 'Guide sections') }}
      </button>
      <span>{{ locale.toUpperCase() }}</span>
    </header>
    <aside
      id="oz-guide-navigation"
      class="oz-guide-sidebar"
      :aria-label="ui('Навигация по руководству', 'Guide navigation')"
    >
      <div class="oz-guide-sidebar-inner">
        <label class="oz-guide-search">
          <i class="bi bi-search" aria-hidden="true"></i>
          <input
            v-model="query"
            type="search"
            :placeholder="ui('Поиск по руководству', 'Search the guide')"
            :aria-label="ui('Поиск по руководству', 'Search the guide')"
          />
        </label>
        <div v-if="query.trim()" class="oz-guide-result-count" role="status">
          {{ ui('Найдено статей:', 'Articles found:') }} {{ filteredArticles.length }}
          <span v-if="searchLoading"> · {{ ui('Индексируется текст…', 'Indexing text…') }}</span>
        </div>
        <div v-if="query.trim() && searchError" class="oz-guide-search-error" role="status">
          <p>
            {{
              ui(
                'Поиск по тексту недоступен. Показаны совпадения в названиях и описаниях.',
                'Full-text search is unavailable. Showing matches in titles and summaries.',
              )
            }}
          </p>
          <button type="button" :disabled="searchLoading" @click="indexBodies">
            {{ ui('Повторить поиск по тексту', 'Retry full-text search') }}
          </button>
        </div>
        <nav class="oz-guide-navigation">
          <router-link
            :to="guidePath()"
            class="oz-guide-nav-index"
            :aria-current="!slug ? 'page' : undefined"
            @click="navOpen = false"
            ><i class="bi bi-book" aria-hidden="true"></i
            >{{ ui('Все разделы', 'All sections') }}</router-link
          >
          <div v-for="group in groups" :key="group.id" class="oz-guide-nav-group">
            <button
              type="button"
              class="oz-guide-group-toggle"
              :disabled="Boolean(query.trim())"
              :aria-expanded="isGroupOpen(group.id)"
              :aria-controls="`oz-guide-group-${group.id}`"
              @click="toggleGroup(group.id)"
            >
              <i :class="`bi ${groupIcon(group.id)}`" aria-hidden="true"></i>
              <span>{{ groupTitle(group.id) }}</span>
              <i
                class="bi bi-chevron-down oz-guide-group-chevron"
                :class="{ 'oz-guide-chevron-open': isGroupOpen(group.id) }"
                aria-hidden="true"
              ></i>
            </button>
            <div
              :id="`oz-guide-group-${group.id}`"
              class="oz-guide-disclosure"
              :class="{ 'oz-guide-disclosure--open': isGroupOpen(group.id) }"
              :inert="isGroupOpen(group.id) ? undefined : true"
            >
              <div class="oz-guide-group-items">
                <router-link
                  v-for="item in group.articles"
                  :key="item.id"
                  :to="guidePath(item.id)"
                  :aria-current="article?.id === item.id ? 'page' : undefined"
                  @click="navOpen = false"
                >
                  {{ title(item) }}
                  <span
                    v-if="item.status === 'pending'"
                    class="oz-guide-nav-marker"
                    :title="statusLabel(item.status)"
                    >○</span
                  >
                </router-link>
              </div>
            </div>
          </div>
          <p v-if="query.trim() && !filteredArticles.length" class="oz-guide-empty">
            {{
              ui(
                'Попробуйте другое слово или смените язык.',
                'Try another word or switch the language.',
              )
            }}
          </p>
        </nav>
        <footer class="oz-guide-sidebar-footer">
          <button
            v-if="!query.trim()"
            type="button"
            class="oz-guide-collapse"
            @click="toggleAllGroups"
          >
            <i
              class="bi"
              :class="hasOpenGroups ? 'bi-dash-lg' : 'bi-plus-lg'"
              aria-hidden="true"
            ></i>
            {{
              hasOpenGroups
                ? ui('Свернуть всё', 'Collapse all')
                : ui('Развернуть всё', 'Expand all')
            }}
          </button>
          <div class="oz-guide-language" :aria-label="ui('Язык руководства', 'Guide language')">
            <span>{{ ui('Язык', 'Language') }}</span>
            <button
              v-for="lang in ['ru', 'en']"
              :key="lang"
              type="button"
              :aria-pressed="locale === lang"
              :lang="lang"
              @click="setLanguage(lang)"
            >
              {{ lang.toUpperCase() }}
            </button>
          </div>
        </footer>
      </div>
    </aside>
    <main ref="main" class="oz-guide-main" tabindex="-1">
      <div v-if="!slug" class="oz-guide-index">
        <div class="oz-guide-eyebrow">{{ ui('Документация', 'Documentation') }}</div>
        <h1>{{ ui('Руководство по ozProtect', 'ozProtect guide') }}</h1>
        <p class="oz-guide-intro">
          {{
            ui(
              'Проекты, серверы, модерация, настройки и оплата. Выберите раздел или найдите нужное действие.',
              'Projects, servers, moderation, settings and billing. Choose a section or search for an action.',
            )
          }}
        </p>
        <div
          class="oz-guide-index-groups"
          :class="{ 'oz-guide-index-groups--search': query.trim() }"
        >
          <section v-for="group in groups" :key="group.id" class="oz-guide-index-group">
            <h2>
              <i :class="`bi ${groupIcon(group.id)}`" aria-hidden="true"></i
              >{{ groupTitle(group.id) }}
            </h2>
            <router-link
              v-for="item in group.articles"
              :key="item.id"
              :to="guidePath(item.id)"
              class="oz-guide-index-row"
            >
              <span class="oz-guide-index-copy"
                ><strong>{{ title(item) }}</strong
                ><span v-if="query.trim()" class="oz-guide-index-summary">{{
                  localize(item.summary)
                }}</span></span
              >
              <span
                v-if="item.status !== 'available'"
                class="oz-guide-status"
                :class="`oz-guide-status--${item.status}`"
                >{{ statusLabel(item.status) }}</span
              >
              <i class="bi bi-chevron-right" aria-hidden="true"></i>
            </router-link>
          </section>
        </div>
        <p v-if="!groups.length" class="oz-guide-empty">
          {{ ui('Статей пока нет по этому запросу.', 'No articles match this search.') }}
        </p>
      </div>
      <div v-else-if="!article" class="oz-guide-index">
        <h1>{{ ui('Статья не найдена', 'Article not found') }}</h1>
        <p>
          {{
            ui(
              'Проверьте адрес или выберите раздел в меню.',
              'Check the address or choose a section in the menu.',
            )
          }}
        </p>
        <router-link :to="guidePath()">{{
          ui('Открыть руководство', 'Open the guide')
        }}</router-link>
      </div>
      <div v-else class="oz-guide-reading-layout">
        <article class="oz-guide-article is-selectable" :aria-busy="loading">
          <header class="oz-guide-article-meta">
            <router-link :to="guidePath()">{{ ui('Руководство', 'Guide') }}</router-link>
            <span aria-hidden="true">/</span><span>{{ groupTitle(article.group) }}</span>
            <span
              v-if="article.status !== 'available'"
              class="oz-guide-status"
              :class="`oz-guide-status--${article.status}`"
              >{{ statusLabel(article.status) }}</span
            >
          </header>
          <section v-if="tocHeadings.length && !loading" class="oz-guide-inline-toc">
            <button
              type="button"
              :aria-expanded="tocOpen"
              aria-controls="oz-guide-contents"
              @click="tocOpen = !tocOpen"
            >
              <i class="bi bi-list-ul" aria-hidden="true"></i>
              {{ ui('Содержание статьи', 'Article contents') }}
              <i
                class="bi bi-chevron-down"
                :class="{ 'oz-guide-chevron-open': tocOpen }"
                aria-hidden="true"
              ></i>
            </button>
            <div
              id="oz-guide-contents"
              class="oz-guide-disclosure"
              :class="{ 'oz-guide-disclosure--open': tocOpen }"
              :inert="tocOpen ? undefined : true"
            >
              <div class="oz-guide-disclosure-inner">
                <nav :aria-label="ui('Оглавление статьи', 'Article contents')">
                  <a
                    v-for="heading in tocHeadings"
                    :key="heading.id"
                    :href="`#${heading.id}`"
                    @click.prevent="navigate(`#${heading.id}`)"
                    >{{ heading.text }}</a
                  >
                </nav>
              </div>
            </div>
          </section>
          <p v-if="loading" role="status">{{ ui('Загрузка статьи…', 'Loading article…') }}</p>
          <GuideArticleContent
            v-else-if="source !== null"
            :key="`${article.id}-${locale}`"
            :tokens="document.tokens"
            :article-id="article.id"
            :status="article.status"
            :locale="locale"
            :assets="assets"
            :find-article="findArticle"
            @navigate="navigate"
            @zoom="openZoom"
          />
          <template v-else>
            <h1>{{ title(article) }}</h1>
            <p role="status">
              {{
                loadError
                  ? ui(
                      'Не удалось загрузить статью. Повторите попытку.',
                      'The article could not be loaded. Try again.',
                    )
                  : ui(
                      'Текст на выбранном языке пока недоступен.',
                      'The text is not available in this language yet.',
                    )
              }}
            </p>
            <button v-if="loadError" type="button" @click="loadCurrent">
              {{ ui('Повторить', 'Retry') }}
            </button>
          </template>
          <nav class="oz-guide-pagination" :aria-label="ui('Соседние статьи', 'Adjacent articles')">
            <router-link v-if="previous" :to="guidePath(previous.id)"
              ><small>← {{ ui('Предыдущая', 'Previous') }}</small
              >{{ title(previous) }}</router-link
            >
            <router-link v-if="next" :to="guidePath(next.id)"
              ><small>{{ ui('Следующая', 'Next') }} →</small>{{ title(next) }}</router-link
            >
          </nav>
        </article>
        <nav
          v-if="tocHeadings.length && !loading"
          class="oz-guide-toc"
          :aria-label="ui('На этой странице', 'On this page')"
        >
          <h2>{{ ui('На этой странице', 'On this page') }}</h2>
          <a
            v-for="heading in tocHeadings"
            :key="heading.id"
            :href="`#${heading.id}`"
            :class="{ 'oz-guide-toc-sub': heading.depth > 2 }"
            @click.prevent="navigate(`#${heading.id}`)"
            >{{ heading.text }}</a
          >
        </nav>
      </div>
    </main>
    <Teleport to="body">
      <Transition name="oz-guide-zoom">
        <div v-if="zoom" class="oz-guide-zoom" @click.self="closeZoom" @keydown="zoomKeydown">
          <div
            ref="zoomDialog"
            class="oz-guide-zoom-dialog"
            role="dialog"
            aria-modal="true"
            :aria-label="zoom.caption || zoom.alt || ui('Изображение', 'Image')"
            tabindex="-1"
          >
            <button
              ref="zoomClose"
              type="button"
              class="oz-guide-zoom-close"
              :aria-label="ui('Закрыть изображение', 'Close image')"
              @click="closeZoom"
            >
              <i class="bi bi-x-lg" aria-hidden="true"></i>
            </button>
            <img :src="zoom.src" :alt="zoom.alt" />
            <p v-if="zoom.caption" class="is-selectable">{{ zoom.caption }}</p>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<script>
import GuideArticleContent from '../guide/components/GuideArticleContent.vue';
import {
  articles,
  findArticle,
  groupLabels,
  guideAssets,
  loadArticle,
  loadSearchBodies,
  localized,
} from '../guide/catalog.mjs';
import { parseMarkdown, resolveGuideLink } from '../guide/markdown.mjs';

export default {
  name: 'DevGuide',
  components: { GuideArticleContent },
  data() {
    return {
      query: '',
      navOpen: false,
      tocOpen: false,
      expandedGroups: {},
      pageLoadPromise: null,
      navigationVersion: 0,
      activeViewTransition: null,
      source: null,
      loading: false,
      loadError: false,
      searchBodies: {},
      searchLoading: false,
      searchError: false,
      loadVersion: 0,
      searchVersion: 0,
      zoom: null,
      zoomTrigger: null,
      bodyOverflow: '',
      assets: guideAssets,
    };
  },
  computed: {
    locale() {
      const requested = this.$route.query.lang;
      return requested === 'ru' || requested === 'en'
        ? requested
        : String(this.$i18n?.locale || 'ru')
            .toLowerCase()
            .startsWith('en')
        ? 'en'
        : 'ru';
    },
    slug() {
      return String(this.$route.params.page || '');
    },
    article() {
      return findArticle(this.slug);
    },
    document() {
      return parseMarkdown(this.source || '');
    },
    tocHeadings() {
      return this.document.headings.filter((heading) => heading.depth > 1 && heading.depth <= 3);
    },
    filteredArticles() {
      const terms = this.query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
      if (!terms.length) return articles;
      return articles.filter((item) => {
        const haystack = [
          this.title(item),
          this.localize(item.summary),
          ...(item.tags?.[this.locale] || []),
          this.searchBodies[item.id] || '',
        ]
          .join(' ')
          .toLocaleLowerCase();
        return terms.every((term) => haystack.includes(term));
      });
    },
    groups() {
      const groups = new Map();
      for (const item of this.filteredArticles) {
        if (!groups.has(item.group)) groups.set(item.group, { id: item.group, articles: [] });
        groups.get(item.group).articles.push(item);
      }
      return [...groups.values()];
    },
    previous() {
      return articles[articles.indexOf(this.article) - 1];
    },
    next() {
      return this.article ? articles[articles.indexOf(this.article) + 1] : null;
    },
    hasOpenGroups() {
      return this.groups.some((group) => this.expandedGroups[group.id]);
    },
  },
  created() {
    this.$Page.SetTitle('ozp_guide');
    this.$state.dev.context_menu = [];
    this.expandedGroups = { [this.article?.group || 'getting-started']: true };
    this.loadCurrent();
    this.indexBodies();
  },
  mounted() {
    this.$Page.Mounted();
  },
  beforeUnmount() {
    this.navigationVersion++;
    this.activeViewTransition?.skipTransition();
    delete document.documentElement.dataset.ozGuideTransition;
    this.loadVersion++;
    this.searchVersion++;
    this.closeZoom();
    this.$Page.Unmounted();
  },
  methods: {
    findArticle,
    ui(ru, en) {
      return this.locale === 'ru' ? ru : en;
    },
    localize(value) {
      return localized(value, this.locale);
    },
    title(item) {
      return this.localize(item.title);
    },
    groupTitle(id) {
      return this.localize(groupLabels[id]) || id;
    },
    groupIcon(id) {
      return (
        {
          'getting-started': 'bi-shield-check',
          account: 'bi-person',
          projects: 'bi-hdd-stack',
          moderation: 'bi-shield',
          players: 'bi-people',
          settings: 'bi-sliders',
          insights: 'bi-activity',
          integrations: 'bi-plug',
          billing: 'bi-wallet2',
        }[id] || 'bi-folder'
      );
    },
    isGroupOpen(id) {
      return Boolean(this.query.trim() || this.expandedGroups[id]);
    },
    toggleGroup(id) {
      this.expandedGroups = { ...this.expandedGroups, [id]: !this.isGroupOpen(id) };
    },
    toggleAllGroups() {
      this.expandedGroups = this.hasOpenGroups
        ? {}
        : Object.fromEntries(this.groups.map((group) => [group.id, true]));
    },
    statusLabel(status) {
      if (status === 'pending') return this.ui('В разработке', 'In development');
      if (status === 'limited') return this.ui('Есть ограничения', 'Limited');
      return this.ui('Доступно', 'Available');
    },
    guidePath(id = '') {
      return {
        path: `/guide${id ? `/${encodeURIComponent(id)}` : ''}`,
        query: { ...this.$route.query, lang: this.locale },
      };
    },
    setLanguage(lang) {
      return this.changeGuideRoute(
        {
          path: this.$route.path,
          query: { ...this.$route.query, lang },
          hash: this.$route.hash,
        },
        true,
      );
    },
    loadCurrent() {
      this.pageLoadPromise = this.loadCurrentArticle();
      return this.pageLoadPromise;
    },
    async loadCurrentArticle() {
      const version = ++this.loadVersion;
      this.closeZoom();
      this.source = null;
      this.loadError = false;
      this.loading = Boolean(this.article);
      if (!this.article) {
        await this.$nextTick();
        this.scrollToHash(true);
        return;
      }
      try {
        const source = await loadArticle(this.article.id, this.locale);
        if (version === this.loadVersion) this.source = source;
      } catch {
        if (version === this.loadVersion) this.loadError = true;
      } finally {
        if (version === this.loadVersion) {
          this.loading = false;
          await this.$nextTick();
          this.scrollToHash(true);
        }
      }
    },
    async indexBodies() {
      const version = ++this.searchVersion;
      this.searchLoading = true;
      this.searchError = false;
      this.searchBodies = {};
      try {
        const bodies = await loadSearchBodies(this.locale);
        if (version === this.searchVersion) this.searchBodies = bodies;
      } catch {
        if (version === this.searchVersion) this.searchError = true;
      } finally {
        if (version === this.searchVersion) this.searchLoading = false;
      }
    },
    async navigate(value) {
      const link = resolveGuideLink(value, { findArticle, locale: this.locale });
      if (!link || link.external) return;
      this.navOpen = false;
      if (link.href.startsWith('#')) {
        await this.$router.replace({
          path: this.$route.path,
          query: this.$route.query,
          hash: link.href,
        });
        this.scrollToHash();
      } else await this.changeGuideRoute(link.href);
    },
    handleGuideClick(event) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = event.target.closest?.('a[href]');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      let href = anchor.getAttribute('href');
      if (href.startsWith('#/')) href = href.slice(1);
      if (!href.startsWith('/guide')) return;
      const target = this.$router.resolve(href);
      if (target.path !== '/guide' && !target.path.startsWith('/guide/')) return;
      event.preventDefault();
      event.stopPropagation();
      return this.changeGuideRoute(href);
    },
    async changeGuideRoute(location, replace = false) {
      this.navOpen = false;
      const target = this.$router.resolve(location);
      if (target.fullPath === this.$route.fullPath) return;
      const version = ++this.navigationVersion;
      const targetArticle = findArticle(String(target.params.page || ''));
      const locale = ['ru', 'en'].includes(target.query.lang) ? target.query.lang : this.locale;
      if (targetArticle) await loadArticle(targetArticle.id, locale).catch(() => null);
      if (version !== this.navigationVersion) return;
      this.activeViewTransition?.skipTransition();
      const update = async () => {
        if (version !== this.navigationVersion) return;
        await this.$router[replace ? 'replace' : 'push'](location);
        await this.$nextTick();
        await this.pageLoadPromise;
        await this.$nextTick();
      };
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduced && typeof document.startViewTransition === 'function') {
        if (this.$refs.main) this.$refs.main.dataset.guideMotion = 'view-transition';
        document.documentElement.dataset.ozGuideTransition = String(version);
        const transition = document.startViewTransition(update);
        this.activeViewTransition = transition;
        transition.ready.catch(() => {});
        transition.finished
          .catch(() => {})
          .then(() => {
            if (this.activeViewTransition === transition) {
              this.activeViewTransition = null;
              delete document.documentElement.dataset.ozGuideTransition;
            }
          });
        await transition.updateCallbackDone;
      } else {
        if (this.$refs.main) this.$refs.main.dataset.guideMotion = reduced ? 'reduced' : 'fallback';
        await update();
        if (!reduced && version === this.navigationVersion) {
          this.$refs.main?.animate?.(
            [
              { opacity: 0, transform: 'translateY(8px)' },
              { opacity: 1, transform: 'translateY(0)' },
            ],
            { duration: 240, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
          );
        }
      }
    },
    scrollToHash(reset = false) {
      const main = this.$refs.main;
      if (!main) return;
      let id = '';
      try {
        id = decodeURIComponent(this.$route.hash.slice(1));
      } catch {
        /* Invalid hash falls back to the article top. */
      }
      const heading = id
        ? [...main.querySelectorAll('[id]')].find((element) => element.id === id)
        : null;
      if (heading) {
        const top =
          main.scrollTop +
          heading.getBoundingClientRect().top -
          main.getBoundingClientRect().top -
          20;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        main.scrollTo({ top, behavior: reset || reduced ? 'auto' : 'smooth' });
        heading.focus({ preventScroll: true });
      } else if (reset) main.scrollTop = 0;
    },
    async openZoom(image) {
      this.zoomTrigger = image.trigger;
      this.bodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      this.zoom = { src: image.src, alt: image.alt, caption: image.caption };
      await this.$nextTick();
      this.$refs.zoomClose?.focus({ preventScroll: true });
    },
    closeZoom() {
      if (!this.zoom) return;
      const trigger = this.zoomTrigger;
      this.zoom = null;
      document.body.style.overflow = this.bodyOverflow;
      this.zoomTrigger = null;
      this.$nextTick(() => {
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      });
    },
    zoomKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.closeZoom();
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        this.$refs.zoomClose?.focus({ preventScroll: true });
      }
    },
  },
  watch: {
    slug() {
      this.navOpen = false;
      this.tocOpen = false;
      if (this.article)
        this.expandedGroups = { ...this.expandedGroups, [this.article.group]: true };
      this.loadCurrent();
    },
    locale() {
      this.loadCurrent();
      this.indexBodies();
    },
    '$route.hash'() {
      this.$nextTick(() => this.scrollToHash());
    },
  },
};
</script>
