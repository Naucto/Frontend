import { ChangeDetectionStrategy, Component } from '@angular/core';
import { IconComponent } from '@naucto/ui';

/**
 * The Play mark over the picture of a game that has not started, at twice its size on a picture at
 * least 640px wide. What holds it is the `@container` it measures, and the `group` whose hover and
 * press it shows, where it can be pressed.
 */
@Component({
  selector: 'nc-play-mark',
  imports: [IconComponent],
  templateUrl: './play-mark.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayMarkComponent {}
