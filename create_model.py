import tensorflow as tf
import numpy as np

# Create a simple mock model for testing
# In production, this should be replaced with your actual trained model

print("[INFO] Creating a mock model for testing...")

# Create a simple model
model = tf.keras.Sequential([
    tf.keras.layers.Input(shape=(224, 224, 3)),
    tf.keras.layers.Flatten(),
    tf.keras.layers.Dense(128, activation='relu'),
    tf.keras.layers.Dense(12, activation='softmax')  # 12 classes
])

# Compile the model
model.compile(optimizer='adam', loss='categorical_crossentropy', metrics=['accuracy'])

# Save the model
model.save('best_model.h5')
print("[INFO] Mock model saved as best_model.h5")
