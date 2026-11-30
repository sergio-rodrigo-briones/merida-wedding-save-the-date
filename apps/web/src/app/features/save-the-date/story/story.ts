import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  viewChild,
  viewChildren,
} from '@angular/core';
import { gsap } from 'gsap';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { photoUrl, srcset } from '../../../../content/photos';
import type { Photo, Story as StoryContent } from '../../../../content/wedding.model';
import { format } from '../../../../i18n/i18n';
import { Language } from '../../../../i18n/language';
import { EmbroideryView } from '../../../shared/embroidery/embroidery-view';
import { cornerStitch, diamondBand } from '../../../shared/embroidery/motifs';
import { PhotoViewer } from './photo-viewer/photo-viewer';

/**
 * ScrollTrigger measures where each effect starts and ends when it is created,
 * and again only when the window is resized. The story is created while the card
 * still rises into place (18px lower), so every measurement was 18px off and on
 * tall screens the needle stopped short of Mérida. Re-measure once things settle:
 * when an element around the story finishes moving, or the page changes height
 * (fonts, images).
 */
export function refreshOnLayoutChange(host: HTMLElement): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ScrollTrigger.refresh(), 150);
  };
  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.propertyName === 'transform' && (event.target as Node).contains(host)) refresh();
  };

  document.addEventListener('transitionend', onTransitionEnd);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null;
  observer?.observe(document.body);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('transitionend', onTransitionEnd);
    observer?.disconnect();
  };
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Below the card: the photos sewn onto cotton and joined by one running thread,
 * the thread's route from one city to the other, and the closing hem.
 *
 * Everything renders finished. With motion allowed, scroll drives three effects:
 * a gentle parallax inside each frame, the route being sewn with a needle on it
 * (MotionPath), and the hem sewn the first time it comes into view.
 */
@Component({
  selector: 'app-story',
  imports: [EmbroideryView, PhotoViewer],
  templateUrl: './story.html',
  styleUrl: './story.scss',
})
export class Story {
  readonly story = input.required<StoryContent>();

  private readonly language = inject(Language);
  protected readonly t = this.language.t;
  protected readonly lang = this.language.current;

  protected readonly places = computed(() => ({
    from: this.story().from.name,
    to: this.story().to.name,
  }));
  protected readonly routeLabel = computed(() => format(this.t().story.route, this.places()));
  protected readonly closing = computed(() => format(this.t().story.closing, this.places()));

  protected readonly hem = diamondBand(42);
  protected readonly corners = ['tl', 'tr', 'bl', 'br'] as const;
  protected readonly cornerStitch = cornerStitch;
  protected readonly srcset = srcset;
  protected readonly photoUrl = photoUrl;

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly route = viewChild.required<ElementRef<SVGPathElement>>('route');
  private readonly needle = viewChild.required<ElementRef<SVGCircleElement>>('needle');
  private readonly hemStitches = viewChild.required('hemStitches', { read: EmbroideryView });
  private readonly viewer = viewChild.required(PhotoViewer);
  private readonly photoFrames = viewChildren<ElementRef<HTMLElement>>('photoFrame');

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (prefersReducedMotion()) return;
      gsap.registerPlugin(ScrollTrigger, MotionPathPlugin);
      // A context collects every tween and trigger created here, so one revert() undoes them all.
      const context = gsap.context(() => this.animateOnScroll(), this.host);
      const stopWatching = refreshOnLayoutChange(this.host);
      destroyRef.onDestroy(() => {
        stopWatching();
        context.revert();
      });
    });
  }

  /** Enlarges photo `index`; the viewer grows it out of (and returns it to) these frames. */
  protected openViewer(index: number): void {
    this.viewer().open(
      index,
      this.photoFrames().map((frame) => frame.nativeElement),
    );
  }

  protected isWide(photo: Photo): boolean {
    return photo.width > photo.height;
  }

  /** Rendered width of the photo, matching story.scss, so the browser picks the right file. */
  protected sizes(photo: Photo): string {
    return this.isWide(photo) ? '(min-width: 560px) 480px, 94vw' : '(min-width: 560px) 380px, 88vw';
  }

  private animateOnScroll(): void {
    for (const frame of this.host.querySelectorAll<HTMLElement>('.frame')) {
      gsap.fromTo(
        frame.querySelector('img'),
        { yPercent: -7 },
        {
          yPercent: 7,
          ease: 'none',
          scrollTrigger: { trigger: frame, start: 'top bottom', end: 'bottom top', scrub: true },
        },
      );
    }

    const route = this.route().nativeElement;
    gsap
      .timeline({
        // clamp(): on tall screens the page ends before the route reaches 55%, so the
        // end is capped at the bottom of the page and the needle still arrives in Mérida.
        scrollTrigger: {
          trigger: route,
          start: 'clamp(top 85%)',
          end: 'clamp(bottom 55%)',
          scrub: 0.6,
        },
      })
      .fromTo(route, { strokeDashoffset: 1 }, { strokeDashoffset: 0, ease: 'none' }, 0)
      .to(
        this.needle().nativeElement,
        { motionPath: { path: route, align: route, alignOrigin: [0.5, 0.5] }, ease: 'none' },
        0,
      );

    const hem = this.hemStitches();
    hem.unpick();
    ScrollTrigger.create({
      trigger: this.host.querySelector('.hem'),
      start: 'top 92%',
      once: true,
      onEnter: () => hem.sew(2.4),
    });
  }
}
