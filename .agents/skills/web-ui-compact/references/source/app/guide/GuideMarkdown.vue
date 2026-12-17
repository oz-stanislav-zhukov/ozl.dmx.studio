<script>
import { defineComponent, h, ref } from 'vue';
import { decodeEntities, plainText, resolveGuideAsset, resolveGuideLink } from '../markdown.mjs';

export default defineComponent({
  name: 'GuideMarkdown',
  props: {
    tokens: { type: Array, default: () => [] },
    locale: { type: String, default: 'ru' },
    assets: { type: Object, default: () => ({}) },
    findArticle: { type: Function, required: true },
  },
  emits: ['navigate', 'zoom'],
  setup(props, { emit }) {
    const copied = ref('');
    const copyError = ref('');
    let copySequence = 0;
    const text = (ru, en) => (props.locale === 'ru' ? ru : en);
    const navigate = (event, href) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      emit('navigate', href);
    };
    const copy = async (value, key) => {
      const sequence = ++copySequence;
      try {
        await navigator.clipboard.writeText(value);
        if (sequence === copySequence) {
          copied.value = key;
          copyError.value = '';
        }
      } catch {
        if (sequence === copySequence) copyError.value = key;
      }
    };
    const renderImage = (token, key) => {
      const src = resolveGuideAsset(token.href, props.assets);
      const alt = plainText(token.tokens) || decodeEntities(token.text);
      const caption = decodeEntities(token.title || alt);
      if (!src)
        return h(
          'span',
          { class: 'oz-guide-image-unavailable' },
          text('Изображение недоступно: ', 'Image unavailable: ') + alt
        );
      return h('figure', { key, class: 'oz-guide-figure' }, [
        h(
          'button',
          {
            type: 'button',
            class: 'oz-guide-image-button',
            'aria-label': text('Увеличить изображение: ', 'Enlarge image: ') + alt,
            onClick: (event) => emit('zoom', { src, alt, caption, trigger: event.currentTarget }),
          },
          [h('img', { src, alt, loading: 'lazy', decoding: 'async' })]
        ),
        caption ? h('figcaption', caption) : null,
      ]);
    };
    const renderInline = (tokens = [], prefix = 'i') =>
      tokens.map((token, index) => {
        const key = `${prefix}-${index}`;
        switch (token.type) {
          case 'strong':
            return h('strong', { key }, renderInline(token.tokens, key));
          case 'em':
            return h('em', { key }, renderInline(token.tokens, key));
          case 'del':
            return h('del', { key }, renderInline(token.tokens, key));
          case 'codespan':
            return h('code', { key }, decodeEntities(token.text));
          case 'br':
            return h('br', { key });
          case 'link': {
            const link = resolveGuideLink(token.href, {
              findArticle: props.findArticle,
              locale: props.locale,
            });
            const children = renderInline(token.tokens, key);
            return link
              ? h(
                  'a',
                  {
                    key,
                    href: link.href,
                    title: token.title || undefined,
                    ...(link.external
                      ? { target: '_blank', rel: 'noopener noreferrer' }
                      : { onClick: (event) => navigate(event, link.href) }),
                  },
                  children
                )
              : h('span', { key, class: 'oz-guide-invalid-link' }, children);
          }
          case 'image':
            return renderImage(token, key);
          case 'html':
            return token.raw;
          default:
            return token.tokens
              ? renderInline(token.tokens, key)
              : decodeEntities(token.text ?? token.raw ?? '');
        }
      });
    const paragraph = (token, key) => {
      const output = [];
      let inline = [];
      const flush = () => {
        if (inline.length) output.push(h('p', { key: `${key}-${output.length}` }, renderInline(inline, key)));
        inline = [];
      };
      for (const child of token.tokens ?? []) {
        if (child.type === 'image') {
          flush();
          output.push(renderImage(child, `${key}-${output.length}`));
        } else inline.push(child);
      }
      flush();
      return output;
    };
    const renderBlocks = (tokens = [], prefix = 'b') =>
      tokens.map((token, index) => {
        const key = `${prefix}-${index}`;
        switch (token.type) {
          case 'space':
            return null;
          case 'heading':
            return h(`h${token.depth}`, { key, id: token.guideId, tabindex: -1 }, [
              ...renderInline(token.tokens, key),
              h(
                'a',
                {
                  class: 'oz-guide-heading-anchor',
                  href: `#${token.guideId}`,
                  'aria-label': text('Ссылка на раздел: ', 'Link to section: ') + plainText(token.tokens),
                  onClick: (event) => navigate(event, `#${token.guideId}`),
                },
                '#'
              ),
            ]);
          case 'paragraph':
            return paragraph(token, key);
          case 'text':
            return h(
              'p',
              { key },
              token.tokens ? renderInline(token.tokens, key) : decodeEntities(token.text)
            );
          case 'blockquote':
            return h('blockquote', { key }, renderBlocks(token.tokens, key));
          case 'hr':
            return h('hr', { key });
          case 'code':
            return h('div', { key, class: 'oz-guide-code' }, [
              h('div', { class: 'oz-guide-code-toolbar' }, [
                h('span', String(token.lang || '').split(/\s/)[0]),
                h(
                  'button',
                  { type: 'button', onClick: () => copy(token.text, key) },
                  copied.value === key ? text('Скопировано', 'Copied') : text('Копировать', 'Copy')
                ),
                h(
                  'span',
                  { role: 'status', class: 'oz-guide-copy-status' },
                  copyError.value === key
                    ? text('Выделите код и скопируйте вручную', 'Select the code and copy it manually')
                    : ''
                ),
              ]),
              h('pre', [h('code', token.text)]),
            ]);
          case 'list':
            return h(
              token.ordered ? 'ol' : 'ul',
              {
                key,
                start: token.ordered ? token.start : undefined,
                class: token.items.some((item) => item.task) ? 'oz-guide-task-list' : undefined,
              },
              token.items.map((item, itemIndex) =>
                h('li', { key: itemIndex }, [
                  item.task
                    ? h('input', {
                        type: 'checkbox',
                        checked: item.checked,
                        disabled: true,
                        'aria-label': item.checked
                          ? text('Выполнено', 'Completed')
                          : text('Не выполнено', 'Not completed'),
                      })
                    : null,
                  ...renderBlocks(item.tokens, `${key}-${itemIndex}`),
                ])
              )
            );
          case 'table':
            return h(
              'div',
              {
                key,
                class: 'oz-guide-table-scroll',
                tabindex: 0,
                role: 'region',
                'aria-label': text('Таблица', 'Table'),
              },
              [
                h('table', [
                  h('thead', [
                    h(
                      'tr',
                      token.header.map((cell, column) =>
                        h(
                          'th',
                          { scope: 'col', style: { textAlign: token.align[column] || undefined } },
                          renderInline(cell.tokens, `${key}-h-${column}`)
                        )
                      )
                    ),
                  ]),
                  h(
                    'tbody',
                    token.rows.map((row, rowIndex) =>
                      h(
                        'tr',
                        { key: rowIndex },
                        row.map((cell, column) =>
                          h(
                            'td',
                            { style: { textAlign: token.align[column] || undefined } },
                            renderInline(cell.tokens, `${key}-${rowIndex}-${column}`)
                          )
                        )
                      )
                    )
                  ),
                ]),
              ]
            );
          case 'html':
            return h('pre', { key, class: 'oz-guide-raw-html' }, token.raw);
          default:
            return h('p', { key }, decodeEntities(token.raw ?? token.text ?? ''));
        }
      });
    return () => h('div', { class: 'oz-guide-markdown' }, renderBlocks(props.tokens));
  },
});
</script>
