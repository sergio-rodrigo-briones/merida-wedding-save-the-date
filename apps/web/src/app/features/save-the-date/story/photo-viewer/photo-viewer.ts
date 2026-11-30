import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { gsap } from 'gsap';
import { photoUrl, srcset } from '../../../../../content/photos';
import type { Photo } from '../../../../../content/wedding.model';
import { format } from '../../../../../i18n/i18n';
import { Language } from '../../../../../i18n/language';
import type { ThreadKey } from '../../../../shared/embroidery/embroidery.model';
import { EmbroideryView } from '../../../../shared/embroidery/embroidery-view';
import { cornerStitch, THREADS } from '../../../../shared/embroidery/motifs';

/** Opacity of the dark veil behind the photos once the viewer is open. */
const VEIL = 0.96;
/** A drag this far (in pixels) before deciding whether it is a swipe or a pull-down. */
const AXIS_LOCK = 8;
/** A swipe changes photo past this share of the width, or when it is a quick flick. */
const SWIPE_DISTANCE = 0.15;
const SWIPE_SPEED = 0.45; // px/ms
/** Pulling the photo down this far (or flicking it) closes the viewer. */
const DISMISS_DISTANCE = 110;
const DISMISS_SPEED = 0.5; // px/ms
/** Inline styles GSAP leaves behind on the photo and the controls, removed after each animation. */
const ANIMATED = 'transform,translate,rotate,scale,opacity,visibility';

interface Drag {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly time: number;
  readonly pos: number;
  /** Started on the photo itself (a tap there does not close the viewer). */
  readonly onPhoto: boolean;
  axis: 'x' | 'y' | null;
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Brings any number into [min, max), so the slider loops: wrap(0, 5, 5) is 0, wrap(0, 5, -1) is 4. */
export function wrap(min: number, max: number, value: number): number {
  const range = max - min;
  return min + ((((value - min) % range) + range) % range);
}

/**
 * Full-screen slider for the story photos, in a native modal <dialog>
 * (focus stays inside, Esc closes, the page behind is inert).
 *
 * It loops: every slide is placed by its distance to the current position,
 * wrapped to the nearest side, so after the last photo comes the first one.
 * Positions are written straight to the DOM while dragging, without change
 * detection; the `index` signal only changes when a photo is chosen.
 *
 * A photo grows out of its frame on the page and goes back to the frame of
 * the photo being shown when it closes. With reduced motion it only fades.
 */
@Component({
  selector: 'app-photo-viewer',
  imports: [EmbroideryView],
  templateUrl: './photo-viewer.html',
  styleUrl: './photo-viewer.scss',
  // Clicks and keys inside the dialog bubble up here (the dialog itself is not a control).
  host: { '(click)': 'onDialogClick($event)', '(keydown)': 'onKeydown($event)' },
})
export class PhotoViewer {
  readonly photos = input.required<readonly Photo[]>();

  private readonly language = inject(Language);
  protected readonly t = this.language.t;
  protected readonly lang = this.language.current;

  /** The photo being shown (0-based). */
  readonly index = signal(0);
  protected readonly isOpen = signal(false);
  /** Images are only requested the first time the viewer opens, then kept. */
  protected readonly loaded = signal(false);
  protected readonly loops = computed(() => this.photos().length > 1);
  protected readonly corners = ['tl', 'tr', 'bl', 'br'] as const;
  protected readonly cornerStitch = cornerStitch;
  protected readonly srcset = srcset;
  protected readonly photoUrl = photoUrl;

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly veil = viewChild.required<ElementRef<HTMLElement>>('veil');
  private readonly slides = viewChildren<ElementRef<HTMLElement>>('slide');

  /** Continuous slider position: 2.4 is between the third and fourth photo. */
  private pos = 0;
  /** Where the slider is heading: always a whole number, may grow past the photo count. */
  private target = 0;
  private drag: Drag | null = null;
  private origins: readonly HTMLElement[] = [];
  private closing = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => gsap.killTweensOf(this));
  }

  /**
   * Opens on photo `index`. `origins` are the photos' frames on the page, in
   * the same order: the photo grows out of one and returns to one on close.
   */
  open(index: number, origins: readonly HTMLElement[] = []): void {
    if (this.isOpen()) return;
    this.origins = origins;
    this.closing = false;
    this.pos = this.target = index;
    this.index.set(index);
    this.isOpen.set(true);
    this.loaded.set(true);

    this.dialog().nativeElement.showModal();
    this.layout();
    this.animateIn(index);
  }

  close(): void {
    if (!this.isOpen() || this.closing) return;
    this.closing = true;
    gsap.killTweensOf(this);
    this.animateOut(this.index(), () => {
      this.dialog().nativeElement.close();
      this.isOpen.set(false);
      this.closing = false;
      this.focusOrigin(this.index());
    });
  }

  next(): void {
    this.slideTo(this.target + 1);
  }

  previous(): void {
    this.slideTo(this.target - 1);
  }

  /** Goes to photo `index` the short way round. */
  goTo(index: number): void {
    const count = this.photos().length;
    this.slideTo(this.target + Math.round(wrap(-count / 2, count / 2, index - this.index())));
  }

  protected position(index: number): string {
    return format(this.t().viewer.position, {
      n: String(index + 1),
      total: String(this.photos().length),
    });
  }

  protected goToLabel(index: number): string {
    return format(this.t().viewer.goTo, { n: String(index + 1) });
  }

  /** Colour of the thread that pins photo `index`, for its stitch in the counter. */
  protected threadOf(index: number): string {
    return THREADS[cornerStitch(index)[0] as ThreadKey];
  }

  protected ratio(photo: Photo): number {
    return photo.width / photo.height;
  }

  // Events ----------------------------------------------------------------------

  protected onKeydown(event: KeyboardEvent): void {
    if (!this.loops()) return;
    if (event.key === 'ArrowRight') this.next();
    else if (event.key === 'ArrowLeft') this.previous();
    else return;
    event.preventDefault();
  }

  /** Esc: close with the animation instead of the browser's instant close. */
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.close();
  }

  /** The browser closed the dialog on its own (e.g. a second Esc): keep the state in step. */
  protected onClosed(): void {
    if (this.closing || !this.isOpen()) return;
    gsap.killTweensOf(this);
    this.isOpen.set(false);
    this.focusOrigin(this.index());
  }

  /** A click on the dialog itself (the dark area around the controls) closes it. */
  protected onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.closing) return;
    gsap.killTweensOf(this);
    this.drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      pos: this.pos,
      onPhoto: !!(event.target as Element).closest('.print'),
      axis: null,
    };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  protected onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;

    if (!drag.axis) {
      if (Math.hypot(dx, dy) < AXIS_LOCK) return;
      drag.axis = Math.abs(dx) > Math.abs(dy) && this.loops() ? 'x' : 'y';
    }

    if (drag.axis === 'x') {
      this.pos = drag.pos - dx / this.width(event);
      this.layout();
    } else {
      // Pull-down to dismiss: the photo follows the finger and the veil thins out.
      const pull = Math.max(dy, -40);
      gsap.set(this.currentPrint(), { y: pull });
      gsap.set(this.veil().nativeElement, {
        opacity: VEIL * (1 - Math.min(Math.abs(pull) / 500, 0.6)),
      });
    }
  }

  protected onPointerUp(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    this.drag = null;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const elapsed = Math.max(event.timeStamp - drag.time, 1);
    const cancelled = event.type === 'pointercancel';

    if (drag.axis === 'x') {
      const flick = Math.abs(dx) / elapsed > SWIPE_SPEED;
      const far = Math.abs(dx) > this.width(event) * SWIPE_DISTANCE;
      const step = !cancelled && (flick || far) ? -Math.sign(dx) : 0;
      this.slideTo(Math.round(drag.pos) + step);
    } else if (drag.axis === 'y') {
      if (!cancelled && (dy > DISMISS_DISTANCE || dy / elapsed > DISMISS_SPEED)) {
        this.close();
      } else {
        gsap.to(this.currentPrint(), { y: 0, duration: 0.35, ease: 'power3.out' });
        gsap.to(this.veil().nativeElement, { opacity: VEIL, duration: 0.35 });
      }
    } else if (!cancelled && !drag.onPhoto) {
      // A tap on the dark area beside the photo.
      this.close();
    }
  }

  // Slider ----------------------------------------------------------------------

  private slideTo(target: number): void {
    if (!this.isOpen() || this.closing) return;
    const count = this.photos().length;
    this.target = target;
    this.index.set(wrap(0, count, target));

    gsap.killTweensOf(this);
    if (prefersReducedMotion()) {
      this.pos = target;
      this.layout();
      return;
    }
    gsap.to(this, {
      pos: target,
      duration: 0.5,
      ease: 'power3.out',
      onUpdate: () => this.layout(),
    });
  }

  /**
   * Places every slide by its distance to the current position, wrapped to the
   * nearest side. Only the slides that can be seen (distance below 1) are shown.
   */
  private layout(): void {
    const count = this.photos().length;
    this.slides().forEach(({ nativeElement: slide }, i) => {
      const offset = count > 1 ? wrap(-count / 2, count / 2, i - this.pos) : 0;
      slide.style.transform = `translate3d(calc(${offset} * (100% + var(--gap))), 0, 0)`;
      slide.style.visibility = Math.abs(offset) < 1 ? 'visible' : 'hidden';
    });
  }

  private width(event: PointerEvent): number {
    return (event.currentTarget as HTMLElement).clientWidth || innerWidth;
  }

  // Opening and closing ---------------------------------------------------------

  private currentPrint(): HTMLElement | null {
    return this.slides()[this.index()]?.nativeElement.querySelector('.print') ?? null;
  }

  private chrome(): HTMLElement[] {
    return [...this.dialog().nativeElement.querySelectorAll<HTMLElement>('.top, .controls')];
  }

  /**
   * How to move the enlarged photo so it sits over its frame on the page:
   * same centre, same width, same tilt. Null when the frame is not on screen.
   */
  private toOrigin(index: number): gsap.TweenVars | null {
    const origin = this.origins[index];
    const print = this.currentPrint();
    if (!origin || !print) return null;
    const from = origin.getBoundingClientRect();
    if (from.bottom < 0 || from.top > innerHeight || from.width === 0) return null;

    // Measure without any transform left over from a drag.
    const y = gsap.getProperty(print, 'y') as number;
    const to = print.getBoundingClientRect();
    return {
      x: from.left + from.width / 2 - (to.left + to.width / 2),
      y: from.top + from.height / 2 - (to.top + to.height / 2 - y),
      scale: from.width / to.width,
      rotate: parseFloat(getComputedStyle(origin).rotate) || 0,
    };
  }

  private animateIn(index: number): void {
    const veil = this.veil().nativeElement;
    const print = this.currentPrint();
    if (prefersReducedMotion()) {
      gsap.set(veil, { opacity: VEIL });
      return;
    }
    const origin = this.toOrigin(index);
    gsap.fromTo(veil, { opacity: 0 }, { opacity: VEIL, duration: 0.4, ease: 'power2.out' });
    gsap.from(this.chrome(), { autoAlpha: 0, duration: 0.3, delay: 0.25 });
    if (print) {
      gsap.from(print, {
        ...(origin ?? { scale: 0.92, autoAlpha: 0 }),
        duration: 0.6,
        ease: 'expo.out',
        clearProps: ANIMATED,
      });
    }
  }

  private animateOut(index: number, done: () => void): void {
    const veil = this.veil().nativeElement;
    const print = this.currentPrint();
    if (prefersReducedMotion()) {
      done();
      gsap.set(veil, { opacity: 0 });
      return;
    }
    // Bring the photo's frame into view, so the photo has a place to go back to.
    this.origins[index]?.scrollIntoView({ block: 'nearest' });
    const origin = this.toOrigin(index);

    const timeline = gsap.timeline({
      onComplete: () => {
        done();
        // Only what GSAP animated: 'all' would also wipe the photo's --ratio, which
        // Angular set once and never writes again, and the next open would be cropped.
        gsap.set([print, ...this.chrome()], { clearProps: ANIMATED });
      },
    });
    timeline.to(this.chrome(), { autoAlpha: 0, duration: 0.15 }, 0);
    timeline.to(veil, { opacity: 0, duration: 0.4, ease: 'power2.in' }, 0);
    if (print) {
      timeline.to(
        print,
        { ...(origin ?? { scale: 0.92, autoAlpha: 0 }), duration: 0.45, ease: 'power3.inOut' },
        0,
      );
    }
  }

  private focusOrigin(index: number): void {
    const origin = this.origins[index];
    const button = origin?.querySelector<HTMLElement>('button') ?? origin;
    button?.focus({ preventScroll: true });
  }
}
