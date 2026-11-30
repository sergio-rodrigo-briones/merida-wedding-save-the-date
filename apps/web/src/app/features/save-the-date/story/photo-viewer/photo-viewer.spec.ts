import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { gsap } from 'gsap';
import { WEDDING } from '../../../../../content/wedding.example';
import { Story } from '../story';
import { wrap } from './photo-viewer';

const COUNT = WEDDING.story.photos.length;

async function render() {
  vi.stubGlobal('matchMedia', () => ({ matches: true })); // reduced motion: no animations
  // jsdom has <dialog> but not its modal behaviour, and no scrolling.
  Element.prototype.scrollIntoView ??= () => undefined;
  const proto = HTMLDialogElement.prototype;
  proto.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  proto.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };

  TestBed.configureTestingModule({ imports: [Story], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(Story);
  fixture.componentRef.setInput('story', WEDDING.story);
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;
  const dialog = element.querySelector('dialog') as HTMLDialogElement;

  const openPhoto = async (n: number) => {
    element.querySelectorAll<HTMLButtonElement>('.photos .frame')[n].click();
    await fixture.whenStable();
  };
  const click = async (selector: string) => {
    dialog.querySelector<HTMLButtonElement>(selector)?.click();
    await fixture.whenStable();
  };
  const press = async (key: string) => {
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await fixture.whenStable();
  };
  const counter = () => dialog.querySelector('.count')?.textContent?.replace(/\s+/g, ' ').trim();
  const shown = () => dialog.querySelector('.slide:not([aria-hidden]) img')?.getAttribute('alt');

  return { element, dialog, openPhoto, click, press, counter, shown };
}

describe('wrap', () => {
  it('keeps positions inside the loop in both directions', () => {
    expect(wrap(0, 5, 5)).toBe(0);
    expect(wrap(0, 5, -1)).toBe(4);
    expect(wrap(0, 5, 12)).toBe(2);
    expect(wrap(-2.5, 2.5, 3)).toBe(-2);
  });
});

describe('PhotoViewer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('makes every photo a button that opens a dialog and says it enlarges', async () => {
    const { element } = await render();
    const buttons = [...element.querySelectorAll<HTMLButtonElement>('.photos .frame')];

    expect(buttons).toHaveLength(COUNT);
    expect(buttons[0].getAttribute('aria-haspopup')).toBe('dialog');
    expect(buttons[0].textContent?.trim()).toBe('Ver en grande');
  });

  it('only requests the large images once it is opened', async () => {
    const { dialog, openPhoto } = await render();
    expect(dialog.querySelectorAll('img')).toHaveLength(0);

    await openPhoto(0);
    expect(dialog.querySelectorAll('img')).toHaveLength(COUNT);
  });

  it('opens on the photo that was chosen', async () => {
    const { dialog, openPhoto, counter, shown } = await render();
    await openPhoto(2);

    expect(dialog.open).toBe(true);
    expect(counter()).toBe(`3 / ${COUNT}`);
    expect(shown()).toBe(WEDDING.story.photos[2].alt.es);
  });

  it('loops: after the last photo comes the first, before the first the last', async () => {
    const { openPhoto, click, counter } = await render();
    await openPhoto(COUNT - 1);

    await click('.next');
    expect(counter()).toBe(`1 / ${COUNT}`);

    await click('.previous');
    expect(counter()).toBe(`${COUNT} / ${COUNT}`);
  });

  it('moves with the arrow keys', async () => {
    const { openPhoto, press, counter } = await render();
    await openPhoto(0);

    await press('ArrowLeft');
    expect(counter()).toBe(`${COUNT} / ${COUNT}`);
    await press('ArrowRight');
    await press('ArrowRight');
    expect(counter()).toBe(`2 / ${COUNT}`);
  });

  it('jumps to a photo from its stitch and marks it as the current one', async () => {
    const { dialog, openPhoto, click, counter } = await render();
    await openPhoto(0);

    const stitches = dialog.querySelectorAll<HTMLButtonElement>('.stitches button');
    expect(stitches[0].getAttribute('aria-current')).toBe('true');
    expect(stitches[3].getAttribute('aria-label')).toBe('Ir a la foto 4');

    await click('.stitches li:nth-child(4) button');
    expect(counter()).toBe(`4 / ${COUNT}`);
  });

  it('hides the other photos from screen readers and announces the current one', async () => {
    const { dialog, openPhoto, click } = await render();
    await openPhoto(1);
    await click('.next');

    const visible = dialog.querySelectorAll('.slide:not([aria-hidden])');
    expect(visible).toHaveLength(1);
    expect(visible[0].getAttribute('aria-label')).toBe(`Foto 3 de ${COUNT}`);
    expect(dialog.querySelector('[aria-live]')?.textContent?.trim()).toBe(`Foto 3 de ${COUNT}`);
  });

  it('closes with the button and gives focus back to the photo being shown', async () => {
    const { element, dialog, openPhoto, click } = await render();
    await openPhoto(0);
    await click('.next');

    await click('.close');
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(element.querySelectorAll('.photos .frame')[1]);
  });

  it('keeps the photo proportions after an animated close, so it reopens uncropped', async () => {
    const { dialog, openPhoto, click } = await render();
    vi.stubGlobal('matchMedia', () => ({ matches: false })); // animations on
    const finishAnimations = () =>
      gsap.globalTimeline.getChildren(false, true, true).forEach((t) => t.progress(1));

    await openPhoto(1);
    finishAnimations();
    await click('.close');
    finishAnimations();
    expect(dialog.open).toBe(false);

    await openPhoto(1);
    const print = dialog.querySelector<HTMLElement>('.slide:not([aria-hidden]) .print');
    expect(print?.style.getPropertyValue('--ratio')).toBe(String(1200 / 1800));
  });

  it('closes with Esc', async () => {
    const { dialog, openPhoto } = await render();
    await openPhoto(0);

    const esc = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(esc);

    expect(esc.defaultPrevented).toBe(true); // our close, with its animation
    expect(dialog.open).toBe(false);
  });
});
