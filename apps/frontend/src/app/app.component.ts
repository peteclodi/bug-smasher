import { ChangeDetectionStrategy, Component, inject, type OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LocalDiagnosticsService } from './application/local-diagnostics.service';
import { LocalDiagnosticsDrawerComponent } from './ui/components/local-diagnostics-drawer.component';

@Component({
  selector: 'bs-root',
  imports: [RouterOutlet, LocalDiagnosticsDrawerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <router-outlet />
    <bs-local-diagnostics-drawer />
  `,
})
export class AppComponent implements OnInit {
  private readonly localDiagnostics = inject(LocalDiagnosticsService);

  ngOnInit(): void {
    this.localDiagnostics.start();
  }
}
