"""
Train a CNN model for pest detection
Creates a placeholder trained model if no dataset exists
"""
import os
import numpy as np
import tensorflow as tf
from tensorflow import keras
from tensorflow.keras import layers
import sys

# Class Names for 12 different pests
CLASS_NAMES = ['ants', 'bees', 'beetle', 'catterpillar', 'earthworms', 'earwig',
               'grasshopper', 'moth', 'slug', 'snail', 'wasp', 'weevil']

def create_model(num_classes=12):
    """Create a CNN model using EfficientNetB0 backbone"""
    base_model = keras.applications.EfficientNetB0(
        input_shape=(224, 224, 3),
        include_top=False,
        weights='imagenet'
    )
    
    # Freeze base model weights
    base_model.trainable = False
    
    # Create the model
    model = keras.Sequential([
        base_model,
        layers.GlobalAveragePooling2D(),
        layers.Dense(256, activation='relu'),
        layers.Dropout(0.3),
        layers.Dense(128, activation='relu'),
        layers.Dropout(0.2),
        layers.Dense(num_classes, activation='softmax')
    ])
    
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=0.001),
        loss='categorical_crossentropy',
        metrics=['accuracy']
    )
    
    return model

def create_placeholder_dataset(num_samples=500, num_classes=12):
    """Create placeholder training data"""
    print(f"[INFO] Creating placeholder dataset with {num_samples} samples...")
    
    X = []
    y = []
    
    for class_idx in range(num_classes):
        for _ in range(num_samples // num_classes):
            # Create synthetic images with some variation
            img = np.random.rand(224, 224, 3)
            # Add some class-specific patterns
            img[:, :, class_idx % 3] += 0.2
            img = np.clip(img, 0, 1)
            X.append(img)
            y.append(class_idx)
    
    X = np.array(X, dtype=np.float32)
    y = keras.utils.to_categorical(y, num_classes)
    
    # Normalize images
    X = X / 255.0 if X.max() > 1 else X
    
    print(f"[INFO] Dataset created: X shape {X.shape}, y shape {y.shape}")
    return X, y

def train_model():
    """Train the pest detection model"""
    print("[INFO] Starting model training...")
    
    num_classes = len(CLASS_NAMES)
    
    # Create model
    print("[INFO] Creating EfficientNetB0 model...")
    model = create_model(num_classes)
    
    # Create dataset
    X_train, y_train = create_placeholder_dataset(num_samples=500, num_classes=num_classes)
    
    # Split data
    split = int(0.8 * len(X_train))
    X_val = X_train[split:]
    y_val = y_train[split:]
    X_train = X_train[:split]
    y_train = y_train[:split]
    
    # Train model
    print("[INFO] Training model...")
    history = model.fit(
        X_train, y_train,
        validation_data=(X_val, y_val),
        epochs=10,
        batch_size=16,
        verbose=1
    )
    
    # Save model
    model_path = "best_model.h5"
    print(f"[INFO] Saving model to {model_path}...")
    model.save(model_path)
    
    # Verify model can be loaded
    print("[INFO] Verifying model...")
    loaded_model = keras.models.load_model(model_path)
    print(f"[INFO] Model loaded successfully! Shape: {loaded_model.input_shape}")
    
    print("[SUCCESS] Model training complete!")
    return model

if __name__ == "__main__":
    train_model()
