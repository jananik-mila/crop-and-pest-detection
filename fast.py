"""
Crop and Pest Detection - FastAPI Backend
Complete implementation with image, video, and webcam prediction
"""
import os
import io
import cv2
import numpy as np
import tensorflow as tf
from collections import Counter
from threading import Lock
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.responses import JSONResponse, FileResponse, HTMLResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from tensorflow.keras.preprocessing import image as keras_image
from tensorflow.keras.models import load_model
import uvicorn
from datetime import datetime
from pydantic import BaseModel, Field

# =============================================================================
# CONFIGURATION
# =============================================================================

MODEL_PATH = "best_model.h5"
IMG_SIZE = (224, 224)

CLASS_NAMES = ['ants', 'bees', 'beetle', 'catterpillar', 'earthworms', 'earwig',
               'grasshopper', 'moth', 'slug', 'snail', 'wasp', 'weevil']

CONFIDENCE_THRESHOLD = 0.30
UPLOAD_DIR = "uploads"
SOIL_HISTORY_LIMIT = 20

soil_state_lock = Lock()

# Ensure upload directory exists
os.makedirs(UPLOAD_DIR, exist_ok=True)

# =============================================================================
# LOAD MODEL
# =============================================================================

print("[INFO] Preparing pest detection model loader...")

# =============================================================================
# FASTAPI APP SETUP
# =============================================================================

app = FastAPI(
    title="Crop & Pest Detection API",
    description="Real-time pest and crop detection using deep learning",
    version="1.0.0"
)


class HealthResponse(BaseModel):
    status: str = Field(..., examples=["healthy"])
    model_loaded: bool = Field(..., examples=[True])
    timestamp: str = Field(..., examples=["2026-07-25T10:00:00"])


class SoilDataResponse(BaseModel):
    moisture: int = Field(..., ge=0, le=100, examples=[65])
    temperature: int = Field(..., ge=-20, le=80, examples=[28])
    humidity: int = Field(..., ge=0, le=100, examples=[70])
    sensor_status: str = Field(..., examples=["Online"])
    recommendation: str = Field(..., examples=["Monitor"])
    updated: str = Field(..., examples=["Just now"])
    timestamp: str = Field(..., examples=["2026-07-25T10:00:00"])


class SoilHistoryItem(BaseModel):
    moisture: int
    temperature: int
    humidity: int
    sensor_status: str
    recommendation: str
    updated: str
    timestamp: str


class SoilHistoryResponse(BaseModel):
    history: list[SoilHistoryItem]

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static files - use parent directory paths
STATIC_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'static')
TEMPLATES_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'templates')

if os.path.exists(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def load_pest_model() -> tf.keras.Model | None:
    """Load the TensorFlow model once during startup."""
    print("[INFO] Loading pest detection model...")
    try:
        loaded_model = load_model(MODEL_PATH)
        print(f"[SUCCESS] Model loaded: {MODEL_PATH}")
        return loaded_model
    except Exception as exc:
        print(f"[ERROR] Failed to load model: {exc}")
        return None


def get_model() -> tf.keras.Model | None:
    return getattr(app.state, "model", None)


def get_soil_recommendation(moisture: int) -> str:
    if moisture > 80:
        return "Soil Healthy"
    if moisture >= 50:
        return "Monitor"
    return "Water Required"


def create_soil_snapshot(previous: dict | None = None) -> dict:
    previous = previous or {
        "moisture": 65,
        "temperature": 28,
        "humidity": 70,
    }

    moisture = max(0, min(100, previous["moisture"] + int(np.random.randint(-4, 5))))
    temperature = max(10, min(45, previous["temperature"] + int(np.random.randint(-1, 2))))
    humidity = max(20, min(100, previous["humidity"] + int(np.random.randint(-4, 5))))

    snapshot = {
        "moisture": int(moisture),
        "temperature": int(temperature),
        "humidity": int(humidity),
        "sensor_status": "Online",
        "recommendation": get_soil_recommendation(moisture),
        "updated": "Just now",
        "timestamp": datetime.now().isoformat(),
    }
    return snapshot


def store_soil_snapshot(snapshot: dict) -> None:
    with soil_state_lock:
        current_history = getattr(app.state, "soil_history", [])
        current_history.append(snapshot)
        app.state.soil_history = current_history[-SOIL_HISTORY_LIMIT:]
        app.state.soil_current = snapshot


def get_current_soil_snapshot() -> dict:
    with soil_state_lock:
        current = getattr(app.state, "soil_current", None)
        if current is None:
            current = create_soil_snapshot()
            store_soil_snapshot(current)
        return current


@app.on_event("startup")
async def startup_event() -> None:
    app.state.model = load_pest_model()
    initial_soil = create_soil_snapshot()
    app.state.soil_current = initial_soil
    app.state.soil_history = [initial_soil]

@app.get("/")
async def serve_dashboard():
    """Serve the main dashboard"""
    dashboard_path = os.path.join(TEMPLATES_DIR, 'dashboard.html')
    if os.path.exists(dashboard_path):
        with open(dashboard_path, 'r') as f:
            content = f.read()
        return HTMLResponse(content)
    return {"message": "Dashboard not available"}

# =============================================================================
# HELPER FUNCTIONS
# =============================================================================

def preprocess_image_bytes(image_bytes: bytes) -> tf.Tensor:
    """Preprocess image from bytes"""
    try:
        img = keras_image.load_img(io.BytesIO(image_bytes), target_size=IMG_SIZE)
        img_array = keras_image.img_to_array(img)
        img_array = tf.keras.applications.efficientnet.preprocess_input(img_array)
        return tf.expand_dims(img_array, 0)
    except Exception as e:
        print(f"[ERROR] Failed to preprocess image: {e}")
        raise ValueError(f"Failed to preprocess image: {str(e)}")

def preprocess_frame(frame: np.ndarray) -> tf.Tensor:
    """Preprocess video frame"""
    try:
        frame_resized = cv2.resize(frame, IMG_SIZE)
        img_array = tf.keras.applications.efficientnet.preprocess_input(
            frame_resized.astype("float32")
        )
        return tf.expand_dims(img_array, 0)
    except Exception as e:
        print(f"[ERROR] Failed to preprocess frame: {e}")
        raise ValueError(f"Failed to preprocess frame: {str(e)}")

def predict_pest(image_tensor: tf.Tensor) -> dict:
    """Make prediction on image tensor"""
    model = get_model()
    if model is None:
        raise RuntimeError("Model not loaded")
    
    try:
        predictions = model.predict(image_tensor, verbose=0)
        predicted_index = int(tf.argmax(predictions[0]))
        confidence = float(predictions[0][predicted_index])
        label = CLASS_NAMES[predicted_index]
        
        # Check if confidence is above threshold
        is_pest = confidence > CONFIDENCE_THRESHOLD
        
        return {
            "prediction": label,
            "confidence": round(confidence, 4),
            "is_pest": is_pest,
            "all_predictions": {
                CLASS_NAMES[i]: round(float(predictions[0][i]), 4)
                for i in range(len(CLASS_NAMES))
            }
        }
    except Exception as e:
        print(f"[ERROR] Prediction failed: {e}")
        raise ValueError(f"Prediction failed: {str(e)}")

def get_video_prediction_summary(predictions: list[dict]) -> dict:
    """Summarize frame-level predictions into a single label and confidence."""
    if not predictions:
        return {
            "prediction": "unknown",
            "confidence": 0.0,
            "is_pest": False,
        }

    counts = Counter(item["prediction"] for item in predictions)
    prediction, _ = counts.most_common(1)[0]
    matching_predictions = [item for item in predictions if item["prediction"] == prediction]

    average_confidence = sum(item["confidence"] for item in matching_predictions) / max(len(matching_predictions), 1)
    is_pest = any(item["is_pest"] for item in matching_predictions)

    return {
        "prediction": prediction,
        "confidence": round(float(average_confidence), 4),
        "is_pest": is_pest,
    }

# =============================================================================
# API ENDPOINTS
# =============================================================================

@app.get("/health")
async def health_check() -> HealthResponse:
    """Health check endpoint"""
    return HealthResponse(
        "status": "healthy",
        model_loaded=get_model() is not None,
        timestamp=datetime.now().isoformat(),
    )

@app.post("/predict/image")
async def predict_image(file: UploadFile = File(...)):
    """
    Predict pest/crop type from uploaded image
    
    Returns:
        - prediction: Detected pest/crop name
        - confidence: Confidence score (0-1)
        - is_pest: Boolean indicating if it's a pest
        - all_predictions: Confidence for all classes
    """
    if get_model() is None:
        raise HTTPException(status_code=503, detail="Model not loaded")
    
    try:
        if file.content_type and not file.content_type.startswith("image/"):
            raise HTTPException(status_code=400, detail="Please upload a valid image file")

        contents = await file.read()
        if not contents:
            raise HTTPException(status_code=400, detail="Empty file")
        
        # Preprocess
        tensor = preprocess_image_bytes(contents)
        
        # Predict
        result = predict_pest(tensor)
        
        # Save uploaded file
        safe_name = os.path.basename(file.filename or "image_upload")
        filename = f"{UPLOAD_DIR}/{datetime.now().timestamp()}_{safe_name}"
        os.makedirs(os.path.dirname(filename), exist_ok=True)
        with open(filename, "wb") as f:
            f.write(contents)
        
        return JSONResponse({
            **result,
            "filename": filename,
            "prediction_time": datetime.now().isoformat(),
            "timestamp": datetime.now().isoformat(),
        })
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Image prediction failed: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/predict/video")
async def predict_video(file: UploadFile = File(...), max_frames: int = 30):
    """
    Predict pests/crops in uploaded video
    
    Parameters:
        - file: Video file
        - max_frames: Maximum frames to process
    
    Returns:
        - predictions: List of predictions for each frame
        - total_frames: Total frames processed
        - pest_count: Number of frames detecting pests
    """
    if get_model() is None:
        raise HTTPException(status_code=503, detail="Model not loaded")
    
    try:
        if file.content_type and not file.content_type.startswith("video/"):
            raise HTTPException(status_code=400, detail="Please upload a valid video file")

        contents = await file.read()
        if not contents:
            raise HTTPException(status_code=400, detail="Empty file")
        
        # Save temp video
        temp_video_path = f"{UPLOAD_DIR}/temp_video_{datetime.now().timestamp()}.mp4"
        os.makedirs(os.path.dirname(temp_video_path), exist_ok=True)
        with open(temp_video_path, "wb") as f:
            f.write(contents)
        
        # Process video
        cap = cv2.VideoCapture(temp_video_path)
        predictions = []
        frame_count = 0
        pest_count = 0
        
        while cap.isOpened() and frame_count < max_frames:
            ret, frame = cap.read()
            if not ret:
                break
            
            # Preprocess and predict
            tensor = preprocess_frame(frame)
            result = predict_pest(tensor)
            
            if result["is_pest"]:
                pest_count += 1
            
            predictions.append({
                "frame": frame_count,
                **result
            })
            frame_count += 1
        
        cap.release()
        os.remove(temp_video_path)

        summary = get_video_prediction_summary(predictions)
        
        return JSONResponse({
            "predictions": predictions,
            "total_frames": frame_count,
            "pest_count": pest_count,
            "pest_percentage": round(100 * pest_count / max(frame_count, 1), 2),
            **summary,
            "prediction_time": datetime.now().isoformat(),
            "timestamp": datetime.now().isoformat()
        })
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Video prediction failed: {e}")
        raise HTTPException(status_code=400, detail=str(e))

def run_realtime_webcam_detection(max_frames: int = 10):
    """
    Real-time webcam detection with live visualization
    
    Features:
    - Opens default webcam (cv2.VideoCapture(0))
    - Continuously captures and processes frames
    - Resizes frames to model input size (224, 224)
    - Normalizes and predicts pest type
    - Displays prediction name and confidence on frame
    - Draws green rectangle around frame border
    - Continues until user presses 'q' key
    - Properly releases webcam and destroys windows
    
    Returns:
        dict: Status message when session ends
    """
    if get_model() is None:
        return {"error": "Model not loaded", "status": "failed"}

    max_frames = max(1, int(max_frames or 10))
    
    try:
        # Open default webcam
        cap = cv2.VideoCapture(0)
        
        if not cap.isOpened():
            print("[ERROR] Could not open webcam")
            # Try demo mode with synthetic frames
            print("[INFO] Starting demo mode with synthetic frames...")
            frame_count = 0
            latest_result = {
                "prediction": "unknown",
                "confidence": 0.0,
                "is_pest": False,
            }
            
            while frame_count < max_frames:
                # Generate synthetic frame
                frame = np.random.randint(0, 255, (480, 640, 3), dtype=np.uint8)
                
                # Preprocess and predict
                tensor = preprocess_frame(frame)
                result = predict_pest(tensor)
                latest_result = result
                
                # Draw green rectangle around frame
                cv2.rectangle(frame, (10, 10), (frame.shape[1] - 10, frame.shape[0] - 10), 
                             (0, 255, 0), 3)
                
                # Prepare text
                pred_text = f"{result['prediction']}: {result['confidence']:.2%}"
                is_pest_text = "PEST DETECTED!" if result['is_pest'] else "No pest"
                
                # Display prediction text on frame
                cv2.putText(frame, pred_text, (20, 50), cv2.FONT_HERSHEY_SIMPLEX, 
                           1.0, (0, 255, 0), 2)
                cv2.putText(frame, is_pest_text, (20, 100), cv2.FONT_HERSHEY_SIMPLEX, 
                           1.0, (0, 255, 0) if result['is_pest'] else (255, 255, 255), 2)
                cv2.putText(frame, "Press 'q' to quit | Demo Mode", (20, frame.shape[0] - 20), 
                           cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 1)
                
                # Display frame
                cv2.imshow("Real-Time Pest Detection - Demo Mode", frame)
                
                # Check for 'q' key press (1ms wait)
                if cv2.waitKey(1) & 0xFF == ord('q'):
                    print("[INFO] User pressed 'q', closing demo mode...")
                    break
                
                frame_count += 1
            
            # Release and destroy windows
            cv2.destroyAllWindows()
            return {
                "status": "Webcam session ended successfully (demo mode)",
                "frames_processed": frame_count,
                "mode": "demo",
                **latest_result,
            }
        
        # Real webcam mode
        print("[INFO] Webcam opened successfully, starting real-time detection...")
        frame_count = 0
        latest_result = {
            "prediction": "unknown",
            "confidence": 0.0,
            "is_pest": False,
        }
        
        while frame_count < max_frames:
            ret, frame = cap.read()
            
            if not ret:
                print("[WARNING] Failed to capture frame")
                break
            
            # Flip frame for mirror effect (optional)
            frame = cv2.flip(frame, 1)
            
            # Preprocess and predict
            tensor = preprocess_frame(frame)
            result = predict_pest(tensor)
            latest_result = result
            
            # Draw green rectangle around frame border
            height, width = frame.shape[:2]
            cv2.rectangle(frame, (10, 10), (width - 10, height - 10), 
                         (0, 255, 0), 3)
            
            # Prepare prediction text
            pred_text = f"{result['prediction']}: {result['confidence']:.2%}"
            is_pest_text = "🚨 PEST DETECTED!" if result['is_pest'] else "✓ No pest"
            pest_color = (0, 0, 255) if result['is_pest'] else (0, 255, 0)  # Red for pest, green for safe
            
            # Display prediction on frame
            cv2.putText(frame, pred_text, (20, 50), cv2.FONT_HERSHEY_SIMPLEX, 
                       1.2, (0, 255, 0), 2)
            cv2.putText(frame, is_pest_text, (20, 110), cv2.FONT_HERSHEY_SIMPLEX, 
                       1.2, pest_color, 2)
            
            # Display frame counter and instructions
            cv2.putText(frame, f"Frame: {frame_count}", (20, height - 60), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 1)
            cv2.putText(frame, "Press 'q' to quit", (20, height - 20), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 1)
            
            # Display confidence bars for top 3 classes
            sorted_preds = sorted(result['all_predictions'].items(), 
                                 key=lambda x: x[1], reverse=True)
            for idx, (class_name, conf) in enumerate(sorted_preds[:3]):
                bar_length = int(conf * 300)
                cv2.rectangle(frame, (width - 320, 50 + idx * 40), 
                             (width - 320 + bar_length, 50 + idx * 40 + 25), 
                             (0, 255, 0), -1)
                cv2.putText(frame, f"{class_name}: {conf:.2%}", (width - 315, 70 + idx * 40),
                           cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1)
            
            # Display the frame
            cv2.imshow("Real-Time Pest Detection", frame)
            
            # Check for 'q' key press (delay 1ms)
            key = cv2.waitKey(1) & 0xFF
            if key == ord('q'):
                print("[INFO] User pressed 'q', closing webcam...")
                break
            
            frame_count += 1
        
        # Properly release webcam and destroy windows
        cap.release()
        cv2.destroyAllWindows()
        
        return {
            "status": "Webcam session ended successfully",
            "frames_processed": frame_count,
            "mode": "real",
            **latest_result,
        }
    
    except Exception as e:
        print(f"[ERROR] Real-time webcam detection failed: {e}")
        cv2.destroyAllWindows()
        return {
            "error": str(e),
            "status": "Webcam session ended with error"
        }

@app.get("/predict/webcam")
async def predict_webcam(frames: int = 10):
    """
    Real-time pest detection from webcam with live visualization
    
    Opens the default webcam and displays:
    - Live video feed with predictions
    - Detected pest name and confidence score
    - Green rectangle frame border
    - Confidence bars for top 3 predictions
    - Frame counter
    
    Features:
    - Continuous frame capture and processing
    - Model-based pest classification
    - Real-time text overlay with cv2.putText()
    - Graceful webcam release on exit
    
    User Control:
    - Press 'q' key to exit and close webcam
    
    Returns:
        - status: Session completion message
        - frames_processed: Number of frames analyzed
        - mode: "real" for physical webcam or "demo" if no camera available
    
    Note:
        This endpoint opens a blocking OpenCV window. Best used
        from a terminal or GUI application, not from a web browser.
    """
    if get_model() is None:
        raise HTTPException(status_code=503, detail="Model not loaded")
    
    try:
        # Run real-time detection
        result = run_realtime_webcam_detection(frames)
        
        if "error" in result:
            raise HTTPException(status_code=400, detail=result.get("error"))
        
        return JSONResponse({
            **result,
            "prediction_time": datetime.now().isoformat(),
            "timestamp": datetime.now().isoformat()
        })
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Webcam endpoint failed: {e}")
        raise HTTPException(status_code=400, detail=str(e))

@app.get("/api/classes")
async def get_classes():
    """Get list of pest/crop classes"""
    return JSONResponse({"classes": CLASS_NAMES})

@app.get("/soil-data", response_model=SoilDataResponse, tags=["Soil"])
async def soil_data():
    """Return the current soil moisture snapshot."""
    snapshot = create_soil_snapshot(get_current_soil_snapshot())
    store_soil_snapshot(snapshot)
    return SoilDataResponse(**snapshot)


@app.get("/soil-history", response_model=SoilHistoryResponse, tags=["Soil"])
async def soil_history():
    """Return recent soil moisture readings."""
    with soil_state_lock:
        history = list(getattr(app.state, "soil_history", []))
    return SoilHistoryResponse(history=history[-SOIL_HISTORY_LIMIT:])


@app.get("/api/config")
async def get_config():
    """Get API configuration"""
    return JSONResponse({
        "img_size": IMG_SIZE,
        "confidence_threshold": CONFIDENCE_THRESHOLD,
        "num_classes": len(CLASS_NAMES),
        "classes": CLASS_NAMES
    })

# =============================================================================
# MAIN
# =============================================================================

if __name__ == "__main__":
    print("[INFO] Starting Crop & Pest Detection API...")
    print("[INFO] API Documentation: http://127.0.0.1:3665/docs")
    uvicorn.run("fast:app", host="0.0.0.0", port=3665, reload=True)
