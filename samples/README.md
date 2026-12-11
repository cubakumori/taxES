# samples/

Carpeta para extractos reales de IBKR usados como fixtures de desarrollo.

**El contenido está gitignoreado**: nunca se comitea. Solo este README y el `.gitignore` se versionan.

## Qué dejar aquí

Cualquiera de estos ficheros. Los scripts los localizan por nombre, así que este debe contener el texto indicado (puede llevar prefijos o sufijos, tal como lo descarga IBKR):

- `…DividendReport….csv` — informe fiscal de dividendos (fuente primaria).
- `…ActivityStatement….csv` o `…Informe de Actividad….csv` — actividad completa del año.

## Cómo usarlos

Los scripts de verificación usan el primer fichero de esta carpeta que encaje:

```bash
npm run parse:sample     # DividendReport → eventos parseados
npm run render:irpf      # DividendReport → resumen IRPF por consola
npm run parse:activity   # Informe de Actividad → eventos parseados
```

O con ruta explícita:

```bash
npm run parse:sample -- samples/mi-extracto.csv
```
