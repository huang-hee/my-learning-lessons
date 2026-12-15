// 图标来自 Lucide（https://lucide.dev，ISC 许可，部分源自 Feather 的为 MIT 许可），许可证见 site/docs/public/third-party-notices.txt。
// 路径取自 Figma 组件页的 icon/* 组件，按 16px 基准缩放（线宽 2/24）；maximize 对应 Lucide 的 maximize-2。
// 描边改为 currentColor，颜色由使用处决定
import type { SVGProps } from 'react';

const paths = {
  'alert-triangle': (
    <>
      <path
        d="M14.4867 12L9.15333 2.66667C9.03704 2.46147 8.8684 2.29079 8.66462 2.17205C8.46083 2.0533 8.22919 1.99074 7.99333 1.99074C7.75747 1.99074 7.52584 2.0533 7.32205 2.17205C7.11826 2.29079 6.94962 2.46147 6.83333 2.66667L1.5 12C1.38245 12.2036 1.32082 12.4346 1.32134 12.6697C1.32186 12.9047 1.38452 13.1355 1.50296 13.3385C1.62141 13.5416 1.79143 13.7097 1.9958 13.8259C2.20016 13.942 2.4316 14.0021 2.66667 14H13.3333C13.5673 13.9998 13.797 13.938 13.9995 13.8209C14.202 13.7037 14.3701 13.5354 14.487 13.3327C14.6039 13.1301 14.6654 12.9003 14.6653 12.6663C14.6652 12.4324 14.6036 12.2026 14.4867 12Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M8 6V8.66667" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M8 11.3333H8.00667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'arrow-left': (
    <>
      <path
        d="M8 12.6667L3.33333 8L8 3.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12.6667 8H3.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'arrow-right': (
    <>
      <path
        d="M3.33333 8H12.6667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 3.33333L12.6667 8L8 12.6667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  check: (
    <>
      <path
        d="M13.3333 4L6 11.3333L2.66667 8"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'chevron-down': (
    <>
      <path d="M4 6L8 10L12 6" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  'chevron-left': (
    <>
      <path
        d="M10 12L6 8L10 4"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'chevron-right': (
    <>
      <path d="M6 12L10 8L6 4" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  'circle-check': (
    <>
      <path
        d="M14.6667 8C14.6667 11.6819 11.6819 14.6667 8 14.6667C4.3181 14.6667 1.33333 11.6819 1.33333 8C1.33333 4.3181 4.3181 1.33333 8 1.33333C11.6819 1.33333 14.6667 4.3181 14.6667 8Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6 8L7.33333 9.33333L10 6.66667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'circle-x': (
    <>
      <path
        d="M14.6667 8C14.6667 11.6819 11.6819 14.6667 8 14.6667C4.3181 14.6667 1.33333 11.6819 1.33333 8C1.33333 4.3181 4.3181 1.33333 8 1.33333C11.6819 1.33333 14.6667 4.3181 14.6667 8Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10 6L6 10" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 6L10 10" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  copy: (
    <>
      <path
        d="M6.66667 5.33333H13.3333C14.0697 5.33333 14.6667 5.93029 14.6667 6.66667V13.3333C14.6667 14.0697 14.0697 14.6667 13.3333 14.6667H6.66667C5.93029 14.6667 5.33333 14.0697 5.33333 13.3333V6.66667C5.33333 5.93029 5.93029 5.33333 6.66667 5.33333Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.66667 10.6667C1.93333 10.6667 1.33333 10.0667 1.33333 9.33333V2.66667C1.33333 1.93333 1.93333 1.33333 2.66667 1.33333H9.33333C10.0667 1.33333 10.6667 1.93333 10.6667 2.66667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'external-link': (
    <>
      <path d="M10 2H14V6" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M6.66667 9.33333L14 2"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 8.66667V12.6667C12 13.0203 11.8595 13.3594 11.6095 13.6095C11.3594 13.8595 11.0203 14 10.6667 14H3.33333C2.97971 14 2.64057 13.8595 2.39052 13.6095C2.14048 13.3594 2 13.0203 2 12.6667V5.33333C2 4.97971 2.14048 4.64057 2.39052 4.39052C2.64057 4.14048 2.97971 4 3.33333 4H7.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  file: (
    <>
      <path
        d="M10 1.33333H4C3.64638 1.33333 3.30724 1.47381 3.05719 1.72386C2.80714 1.97391 2.66667 2.31304 2.66667 2.66667V13.3333C2.66667 13.687 2.80714 14.0261 3.05719 14.2761C3.30724 14.5262 3.64638 14.6667 4 14.6667H12C12.3536 14.6667 12.6928 14.5262 12.9428 14.2761C13.1929 14.0261 13.3333 13.687 13.3333 13.3333V4.66667L10 1.33333Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.33333 1.33333V4C9.33333 4.35362 9.47381 4.69276 9.72386 4.94281C9.97391 5.19286 10.313 5.33333 10.6667 5.33333H13.3333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  info: (
    <>
      <path
        d="M14.6667 8C14.6667 11.6819 11.6819 14.6667 8 14.6667C4.3181 14.6667 1.33333 11.6819 1.33333 8C1.33333 4.3181 4.3181 1.33333 8 1.33333C11.6819 1.33333 14.6667 4.3181 14.6667 8Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M8 10.6667V8" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M8 5.33333H8.00667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  list: (
    <>
      <path d="M2 4H2.00667" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 8H2.00667" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 12H2.00667" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.33333 4H14" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.33333 8H14" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.33333 12H14" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  map: (
    <>
      <path
        d="M9.404 3.702C9.58907 3.79448 9.79311 3.84262 10 3.84262C10.2069 3.84262 10.4109 3.79448 10.596 3.702L13.0353 2.482C13.137 2.43117 13.2501 2.40721 13.3637 2.41238C13.4773 2.41755 13.5876 2.45169 13.6843 2.51155C13.781 2.57142 13.8607 2.65501 13.916 2.75439C13.9712 2.85377 14.0002 2.96563 14 3.07933V11.5887C13.9999 11.7124 13.9654 11.8338 13.9003 11.939C13.8352 12.0443 13.7421 12.1293 13.6313 12.1847L10.596 13.7027C10.4109 13.7951 10.2069 13.8433 10 13.8433C9.79311 13.8433 9.58907 13.7951 9.404 13.7027L6.596 12.2987C6.41093 12.2062 6.20689 12.158 6 12.158C5.79311 12.158 5.58907 12.2062 5.404 12.2987L2.96467 13.5187C2.8629 13.5695 2.74982 13.5935 2.63617 13.5883C2.52253 13.5831 2.4121 13.5489 2.31541 13.4889C2.21872 13.429 2.13897 13.3453 2.08376 13.2458C2.02856 13.1464 1.99972 13.0344 2 12.9207V4.412C2.00007 4.28823 2.03459 4.16691 2.0997 4.06165C2.16481 3.95639 2.25795 3.87133 2.36867 3.816L5.404 2.298C5.58907 2.20552 5.79311 2.15738 6 2.15738C6.20689 2.15738 6.41093 2.20552 6.596 2.298L9.404 3.702Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 3.84267V13.8427"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6 2.15733V12.1573"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  maximize: (
    <>
      <path d="M10 2H14V6" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 14H2V10" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M14 2L9.33333 6.66667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2 14L6.66667 9.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  menu: (
    <>
      <path
        d="M2.66667 4H13.3333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.66667 8H13.3333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.66667 12H13.3333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  moon: (
    <>
      <path
        d="M8 2C7.20435 2.79565 6.75736 3.87478 6.75736 5C6.75736 6.12522 7.20435 7.20435 8 8C8.79565 8.79565 9.87478 9.24264 11 9.24264C12.1252 9.24264 13.2044 8.79565 14 8C14 9.18669 13.6481 10.3467 12.9888 11.3334C12.3295 12.3201 11.3925 13.0892 10.2961 13.5433C9.19974 13.9974 7.99334 14.1162 6.82946 13.8847C5.66557 13.6532 4.59647 13.0818 3.75736 12.2426C2.91824 11.4035 2.3468 10.3344 2.11529 9.17054C1.88378 8.00666 2.0026 6.80026 2.45672 5.7039C2.91085 4.60754 3.67988 3.67047 4.66658 3.01118C5.65327 2.35189 6.81331 2 8 2Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  'rotate-ccw': (
    <>
      <path
        d="M2 8C2 9.18669 2.35189 10.3467 3.01118 11.3334C3.67047 12.3201 4.60754 13.0892 5.7039 13.5433C6.80026 13.9974 8.00666 14.1162 9.17054 13.8847C10.3344 13.6532 11.4035 13.0818 12.2426 12.2426C13.0818 11.4035 13.6532 10.3344 13.8847 9.17054C14.1162 8.00666 13.9974 6.80026 13.5433 5.7039C13.0892 4.60754 12.3201 3.67047 11.3334 3.01118C10.3467 2.35189 9.18669 2 8 2C6.32263 2.00631 4.71265 2.66082 3.50667 3.82667L2 5.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2 2V5.33333H5.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  search: (
    <>
      <path
        d="M12.6667 7.33333C12.6667 10.2789 10.2789 12.6667 7.33333 12.6667C4.38781 12.6667 2 10.2789 2 7.33333C2 4.38781 4.38781 2 7.33333 2C10.2789 2 12.6667 4.38781 12.6667 7.33333Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14 14L11.1333 11.1333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  sun: (
    <>
      <path
        d="M10.6667 8C10.6667 9.47276 9.47276 10.6667 8 10.6667C6.52724 10.6667 5.33333 9.47276 5.33333 8C5.33333 6.52724 6.52724 5.33333 8 5.33333C9.47276 5.33333 10.6667 6.52724 10.6667 8Z"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 1.33333V2.66667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 13.3333V14.6667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.28667 3.28667L4.22667 4.22667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11.7733 11.7733L12.7133 12.7133"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M1.33333 8H2.66667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13.3333 8H14.6667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4.22667 11.7733L3.28667 12.7133"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12.7133 3.28667L11.7733 4.22667"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  terminal: (
    <>
      <path
        d="M2.66667 11.3333L6.66667 7.33333L2.66667 3.33333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 12.6667H13.3333"
        strokeWidth="1.33333"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  x: (
    <>
      <path d="M12 4L4 12" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 4L12 12" strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
};

export type IconName = keyof typeof paths;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
}

/** 16px 基准、线宽 2/24 的线性图标；默认装饰性（aria-hidden），需要含义时在使用处加文字。 */
export function Icon({ name, size = 16, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
