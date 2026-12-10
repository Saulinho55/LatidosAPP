Configuración en Netlify (si lo conectas a GitHub):

Base directory: latidos-app
Build command: npm run build
Publish directory: latidos-app/dist

## Despliegue en AWS Amplify Hosting

El archivo `amplify.yml` de la raíz ya define el build (monorepo con `appRoot: latidos-app`, salida `dist`).

1. En la consola de Amplify: *Create new app* → GitHub → este repositorio → rama `main`. Marca "My app is a monorepo" con carpeta `latidos-app`.
2. Variables de entorno (por rama): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_RECAPTCHA_SITE_KEY`. Además `AMPLIFY_MONOREPO_APP_ROOT=latidos-app`.
3. Añade la rama `iabot` (o `pruebas`) como entorno de pruebas, con sus propias variables (proyecto de Supabase de pruebas).
4. *Hosting → Rewrites and redirects*, regla para la SPA (React Router):
   - Source: `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webmanifest)$)([^.]+$)/>`
   - Target: `/index.html` · Type: `200 (Rewrite)`
5. En Supabase → Authentication → URL Configuration, añade el dominio nuevo `*.amplifyapp.com` (y el dominio propio) a las URLs permitidas, y el dominio en la consola de reCAPTCHA.
