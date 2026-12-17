/**
 * Crop & Pest Detection Dashboard - Frontend JavaScript
 */

const API_BASE_URL = window.location.origin;

let selectedImageFile = null;
let selectedVideoFile = null;
let videoObjectUrl = null;
let webcamRequestController = null;
let webcamStream = null;
let webcamAnimationFrameId = null;
let webcamFrameCount = 0;
let webcamStartedAt = 0;
let soilRequestInFlight = false;
let soilIntervalId = null;
let soilSnapshot = {
    moisture: 65,
    temperature: 28,
    humidity: 70,
    sensor_status: 'Online',
    recommendation: 'Soil Healthy',
    updated: 'Just now',
    timestamp: new Date().toISOString(),
};

// =========================================================================
// HELPERS
// =========================================================================

function apiUrl(path) {
    return `${API_BASE_URL}${path}`;
}

function getElement(id) {
    return document.getElementById(id);
}

function parseJsonSafely(response) {
    return response
        .json()
        .catch(async () => {
            const text = await response.text();
            return { detail: text || 'Unexpected server response' };
        });
}

function setButtonBusy(button, isBusy, busyLabel) {
    if (!button) return;
    if (isBusy) {
        if (!button.dataset.originalText) {
            button.dataset.originalText = button.textContent.trim();
        }
        button.textContent = busyLabel;
        button.disabled = true;
    } else {
        button.textContent = button.dataset.originalText || button.textContent;
        button.disabled = false;
    }
}

function showToast(message, type = 'info') {
    const container = getElement('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast-message toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    window.setTimeout(() => {
        toast.classList.remove('show');
        window.setTimeout(() => toast.remove(), 250);
    }, 3200);
}

function showTab(tabName, triggerElement) {
    document.querySelectorAll('.tab-content').forEach((element) => {
        element.classList.remove('active');
    });

    const tab = getElement(tabName);
    if (tab) {
        tab.classList.add('active');
    }

    document.querySelectorAll('.nav-menu a').forEach((element) => {
        element.classList.remove('active');
    });

    if (triggerElement) {
        triggerElement.classList.add('active');
    } else {
        const link = document.querySelector(`.nav-menu a[data-tab="${tabName}"]`);
        if (link) {
            link.classList.add('active');
        }
    }

    if (tabName === 'soil-monitoring') {
        startSoilMonitoring();
    }
}

function switchPredictionTab(tabName, triggerElement) {
    document.querySelectorAll('.tab-panel').forEach((element) => {
        element.classList.remove('active');
    });

    const tab = getElement(`${tabName}-tab`);
    if (tab) {
        tab.classList.add('active');
    }

    document.querySelectorAll('.tab-button').forEach((element) => {
        element.classList.remove('active');
    });

    if (triggerElement) {
        triggerElement.classList.add('active');
    } else {
        const button = document.querySelector(`.tab-button[data-prediction-tab="${tabName}"]`);
        if (button) {
            button.classList.add('active');
        }
    }
}

function showLoading(show = true, text = 'Processing...') {
    const spinner = getElement('loading-spinner');
    const loadingText = getElement('loading-text');

    if (!spinner || !loadingText) return;

    if (show) {
        spinner.classList.remove('hidden');
        loadingText.textContent = text;
    } else {
        spinner.classList.add('hidden');
    }
}

function clearResults() {
    const resultsContainer = getElement('results-container');
    if (resultsContainer) {
        resultsContainer.classList.add('hidden');
    }
}

function setHidden(element, hidden) {
    if (!element) return;
    element.classList.toggle('hidden', hidden);
}

function setImagePreview(file) {
    if (!file) return;

    const previewImage = getElement('image-preview-img');
    const previewContainer = getElement('image-preview');

    if (previewImage && previewContainer) {
        const reader = new FileReader();
        reader.onload = (event) => {
            previewImage.src = event.target.result;
            previewContainer.classList.remove('hidden');
        };
        reader.readAsDataURL(file);
    }
}

function setVideoPreview(file) {
    if (!file) return;

    const previewContainer = getElement('video-preview');
    const previewPlayer = getElement('video-preview-player');

    if (!previewContainer || !previewPlayer) return;

    if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
    }

    videoObjectUrl = URL.createObjectURL(file);
    previewPlayer.src = videoObjectUrl;
    previewContainer.classList.remove('hidden');
}

function updateSoilUi(snapshot) {
    soilSnapshot = { ...soilSnapshot, ...snapshot };

    const moistureBar = getElement('soil-moisture-bar');
    const moistureValue = getElement('soil-moisture-value');
    const status = getElement('soil-status');
    const recommendation = getElement('soil-recommendation');
    const temperature = getElement('soil-temperature');
    const humidity = getElement('soil-humidity');
    const updated = getElement('soil-updated');
    const apiMessage = getElement('soil-api-message');

    if (moistureBar) {
        moistureBar.style.width = `${soilSnapshot.moisture}%`;
    }

    if (moistureValue) {
        moistureValue.textContent = `${soilSnapshot.moisture}%`;
    }

    if (status) {
        status.textContent = soilSnapshot.sensor_status || 'Online';
    }

    if (recommendation) {
        recommendation.textContent = soilSnapshot.recommendation || 'Monitor';
    }

    if (temperature) {
        temperature.textContent = `${soilSnapshot.temperature}°C`;
    }

    if (humidity) {
        humidity.textContent = `${soilSnapshot.humidity}%`;
    }

    if (updated) {
        updated.textContent = soilSnapshot.updated || 'Just now';
    }

    if (apiMessage) {
        apiMessage.textContent = '';
    }
}

function renderSoilHistory(history) {
    const historyContainer = getElement('soil-history-list');
    if (!historyContainer) return;

    if (!Array.isArray(history) || history.length === 0) {
        historyContainer.innerHTML = '<p style="color:#6b7280;">No history available yet.</p>';
        return;
    }

    historyContainer.innerHTML = history.slice().reverse().map((item) => `
        <div class="soil-history-item">
            <strong>${item.updated || item.timestamp || 'Now'}</strong>
            <span>${item.moisture}% moisture · ${item.temperature}°C · ${item.humidity}% humidity · ${item.recommendation}</span>
        </div>
    `).join('');
}

async function fetchSoilData() {
    if (soilRequestInFlight) return;
    soilRequestInFlight = true;

    const apiMessage = getElement('soil-api-message');

    try {
        const response = await fetch(apiUrl('/soil-data'));
        const data = await parseJsonSafely(response);

        if (!response.ok) {
            throw new Error(data.detail || 'Failed to load soil data');
        }

        updateSoilUi(data);

        const historyResponse = await fetch(apiUrl('/soil-history'));
        const historyData = await parseJsonSafely(historyResponse);
        if (historyResponse.ok) {
            renderSoilHistory(historyData.history || []);
        }
    } catch (error) {
        console.error('Soil monitoring error:', error);
        if (apiMessage) {
            apiMessage.textContent = 'Soil monitoring temporarily unavailable.';
            apiMessage.style.color = '#ef4444';
            apiMessage.style.fontWeight = '600';
        }
        showToast('Soil monitoring unavailable.', 'error');
    } finally {
        soilRequestInFlight = false;
    }
}

function startSoilMonitoring() {
    fetchSoilData();

    if (soilIntervalId) {
        return;
    }

    soilIntervalId = window.setInterval(fetchSoilData, 5000);
}

async function loadHealthStatus() {
    try {
        const response = await fetch(apiUrl('/health'));
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || 'Health check failed');
        }

        if (!data.model_loaded) {
            showToast('Model is not loaded on the backend yet.', 'warning');
        }
    } catch (error) {
        console.error('Health check error:', error);
        showToast('Could not connect to the FastAPI backend.', 'error');
    }
}

    function buildTopPredictions(allPredictions = {}) {
        const entries = Object.entries(allPredictions)
            .sort((left, right) => right[1] - left[1])
            .slice(0, 3);

        if (!entries.length) {
            return '<p style="color:#6b7280;">No prediction scores returned.</p>';
        }

        return entries.map(([name, score], index) => `
            <div class="prediction-item ${index === 0 ? 'prediction-item-top' : ''}">
                <span class="prediction-item-name">${name}</span>
                <div class="prediction-item-bar">
                    <div class="prediction-item-fill" style="width: ${(score * 100).toFixed(1)}%"></div>
                </div>
                <span class="prediction-item-score">${(score * 100).toFixed(1)}%</span>
            </div>
        `).join('');
    }

// =========================================================================
// IMAGE PREDICTION
// =========================================================================

function handleImageSelection(event) {
    const file = event.target.files[0];
    const predictButton = getElement('predict-image-btn');
    const resultBox = getElement('image-result');
    const resultsContainer = getElement('results-container');
    const imageInput = getElement('image-input');

    if (!file) {
        selectedImageFile = null;
        if (predictButton) predictButton.disabled = true;
        return;
    }

    if (!file.type.startsWith('image/')) {
        selectedImageFile = null;
        if (imageInput) imageInput.value = '';
        if (predictButton) predictButton.disabled = true;
        setHidden(resultBox, true);
        showToast('Invalid file. Please choose an image.', 'error');
        return;
    }

    selectedImageFile = file;
    setImagePreview(file);

    if (predictButton) {
        predictButton.disabled = false;
    }

    setHidden(resultBox, true);
    setHidden(resultsContainer, true);
    showToast(`Image selected: ${file.name}`, 'success');
}

async function predictImage() {
    if (!selectedImageFile) {
        showToast('Please select an image first.', 'warning');
        return;
    }

    const predictButton = getElement('predict-image-btn');
    const resultsContainer = getElement('results-container');
    const resultBox = getElement('image-result');
    const formData = new FormData();
    formData.append('file', selectedImageFile);

    try {
        showLoading(true, 'Analyzing image...');
        setButtonBusy(predictButton, true, 'Predicting...');

        const response = await fetch(apiUrl('/predict/image'), {
            method: 'POST',
            body: formData,
        });

        const data = await parseJsonSafely(response);
        if (!response.ok) {
            throw new Error(data.detail || 'Image prediction failed');
        }

        renderImageResults(data);
        setHidden(resultBox, false);
        showToast(`Success: ${data.prediction}`, 'success');
    } catch (error) {
        console.error('Image prediction error:', error);
        showToast(error.message || 'Image prediction failed.', 'error');
    } finally {
        showLoading(false);
        setButtonBusy(predictButton, false);
    }
}

function renderImageResults(result) {
    const resultsContainer = getElement('results-container');
    const imagePrediction = getElement('image-prediction');
    const imageConfidence = getElement('image-confidence');
    const imageMessage = getElement('image-message');
    const imagePredictionTime = getElement('image-prediction-time');

    if (imagePrediction) {
        imagePrediction.textContent = result.prediction || '-';
    }

    if (imageConfidence) {
        imageConfidence.textContent = `${((result.confidence || 0) * 100).toFixed(2)}%`;
    }

    if (imageMessage) {
        imageMessage.textContent = result.is_pest ? 'Success: pest detected.' : 'Success: no pest detected.';
        imageMessage.style.fontWeight = '600';
        imageMessage.style.color = result.is_pest ? '#ef4444' : '#10b981';
    }

    if (imagePredictionTime) {
        imagePredictionTime.textContent = result.prediction_time || result.timestamp || new Date().toLocaleString();
    }

    const predictionRows = buildTopPredictions(result.all_predictions || {});

    if (resultsContainer) {
        resultsContainer.innerHTML = `
            <div class="result-card">
                <div class="result-header">
                    <h3>Prediction Result</h3>
                    <button onclick="clearResults()" class="btn-close">×</button>
                </div>
                <div class="result-body">
                    <div class="prediction-main">
                        <h2>${(result.prediction || '').toUpperCase()}</h2>
                        <p>Confidence: ${(result.confidence * 100).toFixed(2)}%</p>
                        <p>${result.is_pest ? 'PEST DETECTED' : 'NO PEST DETECTED'}</p>
                        <p>Prediction Time: ${result.prediction_time || result.timestamp || new Date().toLocaleString()}</p>
                    </div>
                    <div class="prediction-details">
                        <h4>Top 3 Predictions:</h4>
                        <div id="all-predictions">${predictionRows}</div>
                    </div>
                </div>
            </div>
        `;
        resultsContainer.classList.remove('hidden');
    }
}

// =========================================================================
// VIDEO PREDICTION
// =========================================================================

function handleVideoSelection(event) {
    const file = event.target.files[0];
    const predictButton = getElement('predict-video-btn');
    const videoInfo = getElement('video-info');
    const videoFileName = getElement('video-file-name');
    const videoInput = getElement('video-input');

    if (!file) {
        selectedVideoFile = null;
        if (predictButton) predictButton.disabled = true;
        return;
    }

    if (!file.type.startsWith('video/')) {
        selectedVideoFile = null;
        if (videoInput) videoInput.value = '';
        if (predictButton) predictButton.disabled = true;
        setHidden(videoInfo, true);
        showToast('Invalid file. Please choose a video.', 'error');
        return;
    }

    selectedVideoFile = file;
    setVideoPreview(file);

    if (videoFileName) {
        videoFileName.textContent = `Selected: ${file.name}`;
    }

    if (predictButton) {
        predictButton.disabled = false;
    }

    setHidden(videoInfo, false);
    showToast(`Video selected: ${file.name}`, 'success');
}

async function predictVideo() {
    if (!selectedVideoFile) {
        showToast('Please select a video first.', 'warning');
        return;
    }

    const predictButton = getElement('predict-video-btn');
    const resultsContainer = getElement('results-container');
    const resultBox = getElement('video-result');
    const formData = new FormData();
    formData.append('file', selectedVideoFile);
    formData.append('max_frames', '30');

    try {
        showLoading(true, 'Processing video...');
        setButtonBusy(predictButton, true, 'Predicting...');

        const response = await fetch(apiUrl('/predict/video'), {
            method: 'POST',
            body: formData,
        });

        const data = await parseJsonSafely(response);
        if (!response.ok) {
            throw new Error(data.detail || 'Video prediction failed');
        }

        renderVideoResults(data);
        setHidden(resultBox, false);
        showToast(`Success: ${data.prediction}`, 'success');
    } catch (error) {
        console.error('Video prediction error:', error);
        showToast(error.message || 'Video prediction failed.', 'error');
    } finally {
        showLoading(false);
        setButtonBusy(predictButton, false);
    }
}

function renderVideoResults(result) {
    const resultsContainer = getElement('results-container');
    const videoPrediction = getElement('video-prediction');
    const videoConfidence = getElement('video-confidence');
    const videoFrames = getElement('video-frames');
    const videoMessage = getElement('video-message');
    const videoPredictionTime = getElement('video-prediction-time');

    if (videoPrediction) {
        videoPrediction.textContent = result.prediction || '-';
    }

    if (videoConfidence) {
        videoConfidence.textContent = `${((result.confidence || 0) * 100).toFixed(2)}%`;
    }

    if (videoFrames) {
        videoFrames.textContent = `${result.total_frames || 0}`;
    }

    if (videoMessage) {
        videoMessage.textContent = `Detected pest: ${result.prediction || '-'} · Pest frames: ${result.pest_count || 0} (${result.pest_percentage || 0}%)`;
        videoMessage.style.fontWeight = '600';
        videoMessage.style.color = '#3b82f6';
    }

    if (videoPredictionTime) {
        videoPredictionTime.textContent = result.prediction_time || result.timestamp || new Date().toLocaleString();
    }

    const frameRows = (result.predictions || [])
        .map((prediction) => `
            <div class="prediction-item">
                <span class="prediction-item-name">Frame ${prediction.frame}</span>
                <div class="prediction-item-bar">
                    <div class="prediction-item-fill" style="width: ${(prediction.confidence * 100).toFixed(1)}%"></div>
                </div>
                <span class="prediction-item-score">${prediction.prediction} ${(prediction.confidence * 100).toFixed(1)}%</span>
            </div>
        `)
        .join('');

    if (resultsContainer) {
        resultsContainer.innerHTML = `
            <div class="result-card">
                <div class="result-header">
                    <h3>Video Analysis Results</h3>
                </div>
                <div class="result-body">
                    <div class="prediction-main">
                        <h2>${(result.prediction || '').toUpperCase()}</h2>
                        <p>Confidence: ${(result.confidence * 100).toFixed(2)}%</p>
                        <p>${result.total_frames || 0} frames processed</p>
                        <p>Prediction Time: ${result.prediction_time || result.timestamp || new Date().toLocaleString()}</p>
                    </div>
                    <div class="prediction-details">
                        <h4>Frame Analysis</h4>
                        <div>${frameRows || '<p>No frames were processed.</p>'}</div>
                    </div>
                </div>
            </div>
        `;
        resultsContainer.classList.remove('hidden');
    }
}

// =========================================================================
// WEBCAM PREDICTION
// =========================================================================

async function startBrowserWebcam() {
    if (webcamStream) {
        return webcamStream;
    }

    webcamStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
    });

    const preview = getElement('webcam-preview');
    const video = getElement('webcam-video');
    const overlay = getElement('webcam-overlay');

    if (preview) preview.classList.remove('hidden');
    if (video) {
        video.srcObject = webcamStream;
        await video.play();
    }

    const context = overlay?.getContext('2d');

    webcamFrameCount = 0;
    webcamStartedAt = performance.now();

    const paint = () => {
        const videoElement = getElement('webcam-video');
        const overlayCanvas = getElement('webcam-overlay');
        if (!videoElement || !overlayCanvas || !context || !videoElement.videoWidth) {
            webcamAnimationFrameId = window.requestAnimationFrame(paint);
            return;
        }

        const width = videoElement.clientWidth || videoElement.videoWidth;
        const height = videoElement.clientHeight || videoElement.videoHeight;
        overlayCanvas.width = width;
        overlayCanvas.height = height;

        context.clearRect(0, 0, width, height);
        context.strokeStyle = '#10b981';
        context.lineWidth = 4;
        context.strokeRect(12, 12, width - 24, height - 24);

        context.fillStyle = 'rgba(16, 185, 129, 0.85)';
        context.fillRect(16, 16, 180, 36);
        context.fillStyle = '#fff';
        context.font = 'bold 16px Segoe UI';
        context.fillText('Live Webcam Detection', 28, 40);

        webcamFrameCount += 1;
        const elapsedSeconds = Math.max((performance.now() - webcamStartedAt) / 1000, 0.001);
        const fps = (webcamFrameCount / elapsedSeconds).toFixed(1);

        const fpsEl = getElement('webcam-fps');
        const frameEl = getElement('webcam-frame-number');
        const statusEl = getElement('webcam-status-text');

        if (fpsEl) fpsEl.textContent = fps;
        if (frameEl) frameEl.textContent = `${webcamFrameCount}`;
        if (statusEl) statusEl.textContent = 'Streaming';

        webcamAnimationFrameId = window.requestAnimationFrame(paint);
    };

    webcamAnimationFrameId = window.requestAnimationFrame(paint);
    return webcamStream;
}

function stopBrowserWebcam() {
    if (webcamAnimationFrameId) {
        window.cancelAnimationFrame(webcamAnimationFrameId);
        webcamAnimationFrameId = null;
    }

    if (webcamStream) {
        webcamStream.getTracks().forEach((track) => track.stop());
        webcamStream = null;
    }

    const video = getElement('webcam-video');
    if (video) {
        video.srcObject = null;
    }

    const preview = getElement('webcam-preview');
    if (preview) {
        preview.classList.add('hidden');
    }
}

function renderWebcamResults(result) {
    const resultContainer = getElement('webcam-results');
    const statusText = getElement('webcam-status-text');
    const predictionText = getElement('webcam-prediction');
    const confidenceText = getElement('webcam-confidence');
    const top3Container = getElement('webcam-top3');

    if (statusText) statusText.textContent = result.status || 'Completed';
    if (predictionText) predictionText.textContent = result.prediction || '-';
    if (confidenceText) confidenceText.textContent = `${((result.confidence || 0) * 100).toFixed(2)}%`;

    if (top3Container) {
        top3Container.classList.remove('hidden');
        top3Container.innerHTML = `
            <div class="result-card">
                <div class="result-header">
                    <h3>Webcam Prediction Summary</h3>
                </div>
                <div class="result-body">
                    <div class="prediction-main">
                        <h2>${(result.prediction || 'unknown').toUpperCase()}</h2>
                        <p>Confidence: ${((result.confidence || 0) * 100).toFixed(2)}%</p>
                        <p>${result.is_pest ? 'PEST DETECTED' : 'NO PEST DETECTED'}</p>
                        <p>Frames: ${result.frames_processed || 0}</p>
                    </div>
                    <div class="prediction-details">
                        <h4>Top 3 Predictions:</h4>
                        <div>${buildTopPredictions(result.all_predictions || {})}</div>
                    </div>
                </div>
            </div>
        `;
    }

    if (resultContainer) {
        resultContainer.classList.remove('hidden');
    }
}

async function startWebcamPrediction() {
    const startButton = getElement('start-webcam-btn');
    const stopButton = getElement('stop-webcam-btn');
    const resultContainer = getElement('webcam-results');
    const statusText = getElement('webcam-status-text');
    const predictionText = getElement('webcam-prediction');
    const confidenceText = getElement('webcam-confidence');
    const fpsText = getElement('webcam-fps');
    const frameText = getElement('webcam-frame-number');
    const frames = parseInt(getElement('webcam-frames')?.value || '10', 10) || 10;

    if (webcamRequestController) {
        showToast('Webcam prediction is already running.', 'warning');
        return;
    }

    try {
        webcamRequestController = new AbortController();
        if (startButton) startButton.disabled = true;
        if (stopButton) stopButton.disabled = false;
        if (statusText) statusText.textContent = 'Starting webcam...';
        if (predictionText) predictionText.textContent = 'Analyzing...';
        if (confidenceText) confidenceText.textContent = '-';
        if (fpsText) fpsText.textContent = '0';
        if (frameText) frameText.textContent = '0';
        if (resultContainer) resultContainer.classList.add('hidden');

        await startBrowserWebcam();

        showLoading(true, 'Running webcam prediction...');
        const response = await fetch(apiUrl(`/predict/webcam?frames=${frames}`), {
            method: 'GET',
            signal: webcamRequestController.signal,
        });

        const data = await parseJsonSafely(response);
        if (!response.ok) {
            throw new Error(data.detail || 'Webcam prediction failed');
        }

        renderWebcamResults(data);
        showToast('Webcam prediction completed successfully.', 'success');
    } catch (error) {
        if (error.name === 'AbortError') {
            showToast('Webcam prediction stopped.', 'info');
            if (statusText) statusText.textContent = 'Stopped';
        } else if (error.name === 'NotAllowedError') {
            showToast('Camera permission was denied.', 'error');
            if (statusText) statusText.textContent = 'Permission denied';
            stopBrowserWebcam();
        } else {
            console.error('Webcam prediction error:', error);
            showToast(error.message || 'Webcam prediction failed.', 'error');
            if (statusText) statusText.textContent = 'Error';
        }
    } finally {
        showLoading(false);
        webcamRequestController = null;
        if (startButton) startButton.disabled = false;
        if (stopButton) stopButton.disabled = true;
    }
}

function stopWebcamPrediction() {
    if (webcamRequestController) {
        webcamRequestController.abort();
    }

    stopBrowserWebcam();

    const statusText = getElement('webcam-status-text');
    if (statusText) statusText.textContent = 'Stopped';
}

// =========================================================================
// INITIALIZATION
// =========================================================================

function bindEvents() {
    document.querySelectorAll('.nav-menu a[data-tab]').forEach((element) => {
        element.addEventListener('click', (event) => {
            event.preventDefault();
            showTab(element.dataset.tab, element);
        });
    });

    document.querySelectorAll('.tab-button[data-prediction-tab]').forEach((element) => {
        element.addEventListener('click', () => {
            switchPredictionTab(element.dataset.predictionTab, element);
        });
    });

    const selectImageButton = getElement('select-image-btn');
    const predictImageButton = getElement('predict-image-btn');
    const imageInput = getElement('image-input');

    if (selectImageButton && imageInput) {
        selectImageButton.addEventListener('click', () => imageInput.click());
    }

    if (predictImageButton) {
        predictImageButton.addEventListener('click', predictImage);
    }

    if (imageInput) {
        imageInput.addEventListener('change', handleImageSelection);
    }

    const imageUploadArea = getElement('image-upload-area');
    if (imageUploadArea) {
        imageUploadArea.addEventListener('dragover', (event) => {
            event.preventDefault();
            imageUploadArea.classList.add('dragging');
        });
        imageUploadArea.addEventListener('dragleave', () => {
            imageUploadArea.classList.remove('dragging');
        });
        imageUploadArea.addEventListener('drop', (event) => {
            event.preventDefault();
            imageUploadArea.classList.remove('dragging');
            const file = event.dataTransfer.files[0];
            if (file) {
                if (!file.type.startsWith('image/')) {
                    showToast('Invalid file. Please choose an image.', 'error');
                    return;
                }
                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(file);
                imageInput.files = dataTransfer.files;
                handleImageSelection({ target: imageInput });
            }
        });
    }

    const selectVideoButton = getElement('select-video-btn');
    const predictVideoButton = getElement('predict-video-btn');
    const videoInput = getElement('video-input');

    if (selectVideoButton && videoInput) {
        selectVideoButton.addEventListener('click', () => videoInput.click());
    }

    if (predictVideoButton) {
        predictVideoButton.addEventListener('click', predictVideo);
    }

    if (videoInput) {
        videoInput.addEventListener('change', handleVideoSelection);
    }

    const videoUploadArea = getElement('video-upload-area');
    if (videoUploadArea) {
        videoUploadArea.addEventListener('dragover', (event) => {
            event.preventDefault();
            videoUploadArea.classList.add('dragging');
        });
        videoUploadArea.addEventListener('dragleave', () => {
            videoUploadArea.classList.remove('dragging');
        });
        videoUploadArea.addEventListener('drop', (event) => {
            event.preventDefault();
            videoUploadArea.classList.remove('dragging');
            const file = event.dataTransfer.files[0];
            if (file) {
                if (!file.type.startsWith('video/')) {
                    showToast('Invalid file. Please choose a video.', 'error');
                    return;
                }
                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(file);
                videoInput.files = dataTransfer.files;
                handleVideoSelection({ target: videoInput });
            }
        });
    }

    const startWebcamButton = getElement('start-webcam-btn');
    const stopWebcamButton = getElement('stop-webcam-btn');
    if (startWebcamButton) {
        startWebcamButton.addEventListener('click', startWebcamPrediction);
    }
    if (stopWebcamButton) {
        stopWebcamButton.addEventListener('click', stopWebcamPrediction);
        stopWebcamButton.disabled = true;
    }

    if (getElement('soil-monitoring')?.classList.contains('active')) {
        startSoilMonitoring();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    startSoilMonitoring();
    loadHealthStatus();
});

window.addEventListener('beforeunload', () => {
    if (soilIntervalId) {
        clearInterval(soilIntervalId);
    }
    if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
    }
    if (webcamRequestController) {
        webcamRequestController.abort();
    }
});
