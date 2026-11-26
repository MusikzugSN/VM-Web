import { AsyncPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { VmcInputField, VmCheckboxValues, VmFormField, VmValidFormTypes } from '@vm-components';
import { DIALOG_BUTTON_CLICKS, DIALOG_DATA, DialogBase } from '@vm-utils/dialogs';
import { ConfigService, Dictionary } from '@vm-utils';
import { firstValueFrom, map, Observable } from 'rxjs';
import { PrintService } from './print.service';
import { SnackbarService } from '@vm-utils/snackbar';
import { Router } from '@angular/router';

interface PrintDialogData {
  selectedIds?: number[];
}

@Component({
  selector: 'vmp-print-dialog',
  imports: [VmcInputField, AsyncPipe],
  templateUrl: './vmp-print-dialog.component.html',
  styleUrl: './vmp-print-dialog.component.scss',
})
export class VmpPrintDialog extends DialogBase<boolean> {
  readonly #data = inject<PrintDialogData | undefined>(DIALOG_DATA);
  readonly #buttonClickEvents$ = inject<Observable<string | null>>(DIALOG_BUTTON_CLICKS);
  readonly #printService = inject(PrintService);
  readonly #config = inject(ConfigService);
  readonly #snackbar = inject(SnackbarService);
  readonly #router = inject(Router);

  filesCount = this.#data?.selectedIds?.length ?? 0;

  #changedValues: Dictionary<boolean> = {};
  selectedPrinterName = '';

  marschbuchField: VmFormField = {
    label: 'Marschbuch',
    type: 'checkbox',
    key: 'marschbuch',
    value: 'unchecked',
    labelPosition: 'before',
  };

  printer$ = this.#printService.getPrinters$();

  selector$ = this.printer$.pipe(
    map((printers) => {
      const defaultPrinter = printers.find((p) => p.istStandard)?.name ?? printers[0]?.name ?? '';
      if (!this.selectedPrinterName && defaultPrinter) {
        this.selectedPrinterName = defaultPrinter;
      }

      return {
        key: 'printer',
        type: 'select',
        label: 'Drucker',
        options: printers.map((printer) => ({ value: printer.name, label: printer.name })),
        value: this.selectedPrinterName || defaultPrinter || '',
        required: true,
      } as VmFormField;
    }),
  );

  selectorPlaceholder: VmFormField = {
    type: 'select',
    key: 'printer',
    label: 'Drucker',
    options: [],
    required: true,
    value: '',
  };

  constructor() {
    super();

    this.#buttonClickEvents$.pipe(takeUntilDestroyed()).subscribe(async (x) => {
      if (x === 'print') {
        const selectedIds = this.#data?.selectedIds ?? [];
        if (selectedIds.length === 0) {
          super.closeDialog(false);
          return;
        }

        const marschbuch = this.#changedValues['marschbuch'] ?? false;

        if (selectedIds.length === 1) {
          try {
            const filePath = await firstValueFrom(
              this.#printService.createPrintUrl$(selectedIds, marschbuch),
            );

            await this.#printPdfInline(filePath);
            super.closeDialog(true);
          } catch {
            super.closeDialog(false);
          }

          return;
        }

        let serviceOk: boolean;
        try {
          const health = await firstValueFrom(this.#printService.health$());
          serviceOk = health.status === 'ok';
        } catch {
          serviceOk = false;
        }

        if (!serviceOk) {
          this.#snackbar.raiseError('Druckdienst nicht erreichbar');
          super.closeDialog(false);
          return;
        }

        if (!this.selectedPrinterName) {
          super.closeDialog(false);
          return;
        }

        try {
          const token = await firstValueFrom(
            this.#printService.createPrintToken$(selectedIds, this.#currentFolderId()),
          );
          const result = await firstValueFrom(
            this.#printService.printByToken$(token, this.selectedPrinterName),
          );

          if (result.fehlgeschlagen > 0) {
            this.#snackbar.raiseError(
              `${result.fehlgeschlagen} von ${result.gesamt} nicht gedruckt: ${result.fehler.join(', ')}`,
            );
          } else {
            this.#snackbar.raiseSuccess(`${result.erfolgreich} Noten gedruckt`);
          }
        } catch {
          this.#snackbar.raiseError('Drucken fehlgeschlagen. Läuft der Druckdienst?');
          super.closeDialog(false);
          return;
        }

        super.closeDialog(true);
        return;
      }

      if (x === 'close') {
        super.closeDialog(false);
      }
    });
  }

  storeBooleanChangedValue(newValue: VmValidFormTypes | VmCheckboxValues, key: string): void {
    this.#changedValues[key] = this.#checkboxToBool(newValue);
  }

  storePrinterChange(event: VmValidFormTypes): void {
    const normalized = Array.isArray(event) ? event[0] : event;

    if (normalized === null || normalized === undefined) {
      this.selectedPrinterName = '';
      return;
    }

    this.selectedPrinterName = normalized.toString();
  }

  #currentFolderId(): number | undefined {
    const match = this.#router.url.match(/\/scores\/folders\/(\d+)/);
    return match ? Number(match[1]) : undefined;
  }

  #checkboxToBool(value: VmValidFormTypes | VmCheckboxValues): boolean {
    return value === 'checked';
  }

  async #printPdfInline(filePath: string): Promise<void> {
    const config = await firstValueFrom(this.#config.config$);
    const baseUrl = config?.backedApiUrl ?? window.location.origin;
    const fileUrl = new URL(filePath, baseUrl).toString();

    const iframe = document.createElement('iframe');
    iframe.name = 'pdfIframe';
    document.body.appendChild(iframe);
    iframe.style.display = 'none';
    iframe.onload = function (): void {
      setTimeout(function () {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        URL.revokeObjectURL(fileUrl);
      }, 1);
    };
    iframe.src = fileUrl;
    this.#snackbar.raiseSuccess('Windowsdruck Service geöffnet');
  }
}
