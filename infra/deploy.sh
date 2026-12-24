#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

GCP_PROJECT_ID="${GCP_PROJECT_ID:-bug-smasher-ce9fb}"
GCP_REGION="${GCP_REGION:-us-central1}"
CLOUD_RUN_SERVICE="${CLOUD_RUN_SERVICE:-bug-smasher-api}"
GCS_ARTIFACTS_BUCKET="${GCS_ARTIFACTS_BUCKET:-bug-smasher-ce9fb-artifacts}"
GCP_RUNTIME_SA="${GCP_RUNTIME_SA:-bug-smasher-api@${GCP_PROJECT_ID}.iam.gserviceaccount.com}"
ADMIN_EMAILS="${ADMIN_EMAILS:-pete.clodi@gmail.com}"
IMAGE_TAG="${IMAGE_TAG:-$(git rev-parse --short HEAD)}"
IMAGE_URI="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/bug-smasher/${CLOUD_RUN_SERVICE}"

echo "[deploy] Configuring GCS bucket CORS policy on gs://${GCS_ARTIFACTS_BUCKET}..."
gcloud storage buckets update "gs://${GCS_ARTIFACTS_BUCKET}" \
  --project="${GCP_PROJECT_ID}" \
  --cors-file="${REPO_ROOT}/infra/gcs-cors.json"

echo "[deploy] Authenticating Docker with Artifact Registry (${GCP_REGION}-docker.pkg.dev)..."
gcloud auth configure-docker "${GCP_REGION}-docker.pkg.dev" --quiet

echo "[deploy] Building and pushing container image ${IMAGE_URI}:${IMAGE_TAG}..."
docker build -f infra/Dockerfile \
  -t "${IMAGE_URI}:${IMAGE_TAG}" \
  -t "${IMAGE_URI}:latest" \
  .
docker push "${IMAGE_URI}:${IMAGE_TAG}"
docker push "${IMAGE_URI}:latest"

echo "[deploy] Deploying Cloud Run service ${CLOUD_RUN_SERVICE} in ${GCP_REGION}..."
gcloud run deploy "${CLOUD_RUN_SERVICE}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION}" \
  --image="${IMAGE_URI}:${IMAGE_TAG}" \
  --service-account="${GCP_RUNTIME_SA}" \
  --platform=managed \
  --min-instances=0 \
  --max-instances=3 \
  --memory=512Mi \
  --cpu=1 \
  --allow-unauthenticated \
  --set-env-vars="^|^NODE_ENV=production|GCP_PROJECT_ID=${GCP_PROJECT_ID}|GCS_ARTIFACTS_BUCKET=${GCS_ARTIFACTS_BUCKET}|PUBLIC_BASE_URL=https://${GCP_PROJECT_ID}.web.app|ADMIN_EMAILS=${ADMIN_EMAILS}|SELF_WIDGET_PROJECT_ID=proj_5268fcd32ae64d3c" \
  --set-secrets="SESSION_SECRET=bug-smasher-session-secret:latest,UPLOAD_TOKEN_SECRET=bug-smasher-upload-token-secret:latest,SELF_WIDGET_INGEST_KEY=bug-smasher-self-ingest-key:latest" \
  --quiet

echo "[deploy] Building Angular 22 Admin Web application..."
npm run build --workspace=@bug-smasher/admin-web

echo "[deploy] Deploying Firebase Hosting and Firestore rules/indexes..."
npx -y firebase-tools@latest deploy \
  --only hosting,firestore \
  --project "${GCP_PROJECT_ID}" \
  --non-interactive

echo "[deploy] Running production health and security header checks..."
HEALTH_URL="https://${GCP_PROJECT_ID}.web.app/api/health"
STATUS="$(curl -sS -o /tmp/bug-smasher-health.json -w "%{http_code}" "${HEALTH_URL}")"
echo "GET ${HEALTH_URL} -> HTTP ${STATUS}"
cat /tmp/bug-smasher-health.json
echo ""
test "${STATUS}" -eq 200

HEADERS="$(curl -sSI "https://${GCP_PROJECT_ID}.web.app/")"
echo "${HEADERS}" | grep -iq "x-content-type-options: nosniff"
echo "${HEADERS}" | grep -iq "x-frame-options: deny"
echo "${HEADERS}" | grep -iq "content-security-policy:"
echo "[deploy] Deployment and smoke verification succeeded."
