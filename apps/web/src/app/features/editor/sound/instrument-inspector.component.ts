import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  encodeSample,
  type FilterType,
  type Instrument,
  MAX_SAMPLE_SECONDS,
  midiToNoteName,
  type OscType,
  SAMPLE_RATE,
  type SoundChange,
  type SoundFieldChange,
  toSampleBytes,
} from '@naucto/engine';
import {
  ButtonDirective,
  closedBy,
  HelpDotComponent,
  MarkComponent,
  SegmentedComponent,
  SliderComponent,
  TooltipDirective,
} from '@naucto/ui';

import { DiffStore } from '../diff/diff.store';
import { DiffChangeComponent } from '../diff/diff-change.component';
import { DiffValueComponent } from '../diff/diff-value.component';
import { PresenceSurfaceComponent } from '../work-session/presence-surface.component';
import { EnvelopeGraphComponent } from './envelope-graph.component';
import { pad2 } from './sound-library';
import { WaveGlyphComponent } from './wave-glyph.component';

const OSCS: { value: OscType; label: string }[] = [
  { value: 'square', label: 'Square' },
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Tri' },
  { value: 'saw', label: 'Saw' },
  { value: 'noise', label: 'Noise' },
  { value: 'sample', label: 'PCM' },
];

/**
 * Longest attack, decay or release an instrument may be given, in seconds.
 *
 * A pad wants a second or more to open, and the slider's square curve keeps the short end usable:
 * half the travel is still under a quarter of the range.
 */
const ENV_MAX = 3;

const FILTERS = [
  { value: 'off', label: 'Off' },
  { value: 'lp', label: 'LP' },
  { value: 'hp', label: 'HP' },
  { value: 'bp', label: 'BP' },
];

/** The settings each card holds, for the card to say that one of them changed. */
const CARD_FIELDS = {
  osc: ['osc', 'duty', 'detune', 'glide', 'sampleId', 'sampleRoot'],
  env: ['env.attack', 'env.decay', 'env.sustain', 'env.release'],
  mod: [
    'vibrato.depth',
    'vibrato.rate',
    'vibrato.delay',
    'arp.rate',
    'filter.type',
    'filter.cutoff',
    'filter.resonance',
    'filter.envAmount',
  ],
  mix: ['volume', 'pan'],
} as const;

/** Right panel of the SOUND tab: everything about one instrument. */
@Component({
  selector: 'nc-instrument-inspector',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DiffChangeComponent,
    DiffValueComponent,
    HelpDotComponent,
    MarkComponent,
    SegmentedComponent,
    SliderComponent,
    EnvelopeGraphComponent,
    WaveGlyphComponent,
    PresenceSurfaceComponent,
    TooltipDirective,
  ],
  templateUrl: './instrument-inspector.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InstrumentInspectorComponent {
  readonly inst = input.required<Instrument>();
  /** What diff mode found changed in it, and in the sample it plays. */
  readonly changes = input<readonly SoundFieldChange[]>([]);
  readonly sample = input<SoundChange>();
  private readonly diff = inject(DiffStore);
  private readonly byField = computed(
    () => new Map(this.changes().map((change) => [change.field, change])),
  );
  readonly patched = output<Partial<Instrument>>();
  /** Base64 PCM keyed by sample id — the game document's own `samples` map. */
  readonly samples = input.required<Map<string, string>>();
  /** Emitted with the encoded PCM (or null to drop it); the library owns the document write. */
  readonly sampleChange = output<string | null>();
  /** The oscillator cards are drawn here and not by the kit, so they ask the scope themselves. */
  protected readonly closed = closedBy(() => false);
  protected readonly oscs = OSCS;
  protected readonly ENV_MAX = ENV_MAX;
  protected readonly filters = FILTERS;
  protected readonly envKeys = ['attack', 'decay', 'sustain', 'release'] as const;
  protected readonly maxSampleSeconds = MAX_SAMPLE_SECONDS;
  protected readonly sampleError = signal<{
    key: string;
    params?: Record<string, unknown>;
  } | null>(null);
  protected readonly sampleName = computed(() => this.inst().sampleId ?? null);
  /** What the sample costs, in time and in size, since the budget is the reason it is capped. */
  protected readonly sampleCost = computed(() => {
    const id = this.inst().sampleId;
    const encoded = id ? this.samples().get(id) : undefined;
    if (!encoded) {
      return [];
    }
    const bytes = Math.floor((encoded.length * 3) / 4);
    return [`${(bytes / SAMPLE_RATE).toFixed(1)} s`, `${(bytes / 1024).toFixed(1)} KB`];
  });

  protected changeOf(field: string): SoundFieldChange | undefined {
    return this.byField().get(field);
  }

  /** Whether a setting is marked; one decided is drawn as it was decided. */
  protected isOpen(change: SoundFieldChange | undefined): boolean {
    return !!change && this.diff.isOpen(change);
  }

  protected was(field: string): number {
    const before = this.changeOf(field)?.before;
    return typeof before === 'number' ? before : 0;
  }

  protected cardOpen(card: keyof typeof CARD_FIELDS): boolean {
    return CARD_FIELDS[card].some((field) => this.isOpen(this.changeOf(field)));
  }

  protected cardClass(card: keyof typeof CARD_FIELDS): string {
    return this.cardOpen(card) ? 'bevel-edge-orange bevel-lo-orange' : '';
  }

  protected wasOsc(osc: OscType): boolean {
    const change = this.changeOf('osc');
    return this.isOpen(change) && change?.before === osc;
  }

  protected oscClass(osc: OscType): string {
    const change = this.changeOf('osc');
    if (!this.isOpen(change)) {
      return '';
    }
    if (change?.before === osc) {
      return 'shadow-[inset_0_0_0_3px_var(--nc-hot)] text-hot-ink!';
    }
    return change?.after === osc ? 'outline-3 outline-offset-3 outline-orange' : '';
  }

  protected oscName(osc: unknown): string {
    return OSCS.find((each) => each.value === osc)?.label ?? String(osc);
  }

  protected sampleText(sample: unknown): string {
    return typeof sample === 'string' ? sample : '-';
  }

  protected seconds(value: number): string {
    return value >= 1 ? `${value.toFixed(2)} s` : `${String(Math.round(value * 1000))} ms`;
  }

  protected noteName(midi: number): string {
    return midiToNoteName(midi);
  }

  /** Left/up and right/down cycle the oscillator, wrapping at the ends. */
  protected onOscKey(event: KeyboardEvent): void {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step || this.closed()) {
      return;
    }
    event.preventDefault();
    const at = OSCS.findIndex((osc) => osc.value === this.inst().osc);
    const next = OSCS[(at + step + OSCS.length) % OSCS.length];
    if (next) {
      this.patched.emit({ osc: next.value });
    }
  }

  /**
   * Decoded by the browser, so any format it can play is accepted, then normalised to the console's
   * sample format.
   */
  protected async onSampleFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    this.sampleError.set(null);
    try {
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
      const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
        decoded.getChannelData(i),
      );
      const pcm = toSampleBytes(channels, decoded.sampleRate);
      void ctx.close();
      if (!pcm.length) {
        this.sampleError.set({ key: 'editor.sound.sampleEmpty' });
        return;
      }
      if (decoded.duration > MAX_SAMPLE_SECONDS) {
        this.sampleError.set({
          key: 'editor.sound.sampleTrimmed',
          params: { seconds: MAX_SAMPLE_SECONDS },
        });
      }
      this.sampleChange.emit(encodeSample(pcm));
    } catch {
      this.sampleError.set({ key: 'editor.sound.sampleUndecodable' });
    }
  }

  protected clearSample(): void {
    this.sampleChange.emit(null);
  }

  /** "+3 st" reads as a pitch offset; a bare number reads as anything. */
  protected semis(semitones: number): string {
    return `${semitones > 0 ? '+' : ''}${String(semitones)} st`;
  }

  protected ms(seconds: number): string {
    return seconds ? `${String(Math.round(seconds * 1000))} ms` : 'OFF';
  }

  protected vib(patch: Partial<Instrument['vibrato']>): void {
    this.patched.emit({ vibrato: { ...this.inst().vibrato, ...patch } });
  }
  protected env(patch: Partial<Instrument['env']>): void {
    this.patched.emit({ env: { ...this.inst().env, ...patch } });
  }
  protected filter(patch: Partial<Instrument['filter']>): void {
    this.patched.emit({ filter: { ...this.inst().filter, ...patch } });
  }
  protected arp(rate: number): void {
    this.patched.emit({ arp: { rate } });
  }
  protected asFilter(value: string | undefined): FilterType {
    return value === 'lp' || value === 'hp' || value === 'bp' ? value : 'off';
  }
  protected pct(value: number): string {
    return `${String(Math.round(value * 100))}%`;
  }
  protected dec(value: number): string {
    return value.toFixed(2);
  }
  protected hz(value: number): string {
    return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value));
  }
  protected db(value: number): string {
    return value <= 0 ? '-inf' : `${(20 * Math.log10(value)).toFixed(0)} dB`;
  }
  protected panLabel(value: number): string {
    return Math.abs(value) < 0.05
      ? 'C'
      : value < 0
        ? `L${String(Math.round(-value * 100))}`
        : `R${String(Math.round(value * 100))}`;
  }
  protected readonly pad = pad2;
  protected envReadout(key: 'attack' | 'decay' | 'sustain' | 'release'): string {
    const value = this.inst().env[key];
    if (key === 'sustain') {
      return this.pct(value);
    }
    return this.seconds(value);
  }
  /** Seconds → 0..100 on a square curve so short times get room. */
  protected toSlider(seconds: number, max: number): number {
    return Math.sqrt(Math.max(0, seconds) / max) * 100;
  }
  protected fromSlider(sliderValue: number, max: number): number {
    return Math.round((sliderValue / 100) ** 2 * max * 1000) / 1000;
  }
  protected cutToSlider(hz: number): number {
    return (Math.log(Math.max(100, hz) / 100) / Math.log(120)) * 100;
  }
  protected cutFromSlider(sliderValue: number): number {
    return Math.round(100 * Math.pow(120, sliderValue / 100));
  }
}
