import { Extension, Mark, Node } from '@tiptap/react';
import { isMediaSize, isPictureWidth, isWritingAlignment, isWritingSize, writingImage, writingLink } from './writingMedia';

export const journalWritingTools = [
  Extension.create({
    name: 'writingAlign',
    addGlobalAttributes: () => [{ types: ['paragraph', 'heading'], attributes: { textAlign: {
      default: null,
      parseHTML: element => isWritingAlignment(element.style.textAlign) ? element.style.textAlign : null,
      renderHTML: ({ textAlign }) => isWritingAlignment(textAlign) ? { style: `text-align:${textAlign}` } : {},
    } } }],
  }),
  Mark.create({
    name: 'fontSize',
    addAttributes: () => ({ points: {
      default: null,
      parseHTML: element => Number(element.getAttribute('data-writing-points')),
      renderHTML: ({ points }) => isWritingSize(points) ? { 'data-writing-points': points, style: `font-size:${points}pt` } : {},
    } }),
    parseHTML: () => [{ tag: 'span[data-writing-points]',
      getAttrs: element => isWritingSize(Number(element.getAttribute('data-writing-points'))) ? null : false }],
    renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
  }),
  Mark.create({
    name: 'writingLink',
    inclusive: false,
    addAttributes: () => ({ href: {
      default: null,
      parseHTML: element => writingLink(element.getAttribute('href')),
      renderHTML: ({ href }) => writingLink(href) ? { href: writingLink(href) } : {},
    } }),
    parseHTML: () => [{ tag: 'a[href]', getAttrs: element => writingLink(element.getAttribute('href')) ? null : false }],
    renderHTML: ({ HTMLAttributes }) => ['a', { ...HTMLAttributes, target: '_blank', rel: 'noopener noreferrer' }, 0],
  }),
  Node.create({
    name: 'writingImage',
    group: 'block',
    atom: true,
    draggable: true,
    addAttributes: () => ({
      src: { default: null, renderHTML: ({ src }) => writingImage(src) ? { src } : {} },
      alt: { default: '', renderHTML: ({ alt }) => ({ alt: typeof alt === 'string' ? alt : '' }) },
      size: { default: 'medium', parseHTML: element => element.getAttribute('data-writing-image'),
        renderHTML: ({ size }) => ({ 'data-writing-image': isMediaSize(size) ? size : 'medium' }) },
      textAlign: { default: null,
        parseHTML: element => {
          const align = element.getAttribute('data-writing-align');
          return isWritingAlignment(align) ? align : null;
        },
        renderHTML: ({ textAlign }) => isWritingAlignment(textAlign) ? { 'data-writing-align': textAlign } : {} },
      width: { default: null, parseHTML: element => {
        const width = Number(element.getAttribute('data-writing-width'));
        return isPictureWidth(width) ? width : null;
      }, renderHTML: ({ width }) => isPictureWidth(width) ? { 'data-writing-width': width, style: `width:${width}px` } : {} },
    }),
    parseHTML: () => [{ tag: 'img[data-writing-image]',
      getAttrs: element => writingImage(element.getAttribute('src')) && isMediaSize(element.getAttribute('data-writing-image')) ? null : false }],
    renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
  }),
];
