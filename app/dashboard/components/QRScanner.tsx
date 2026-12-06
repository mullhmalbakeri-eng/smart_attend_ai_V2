"use client";
import { useEffect, useRef, useState } from "react";
import { Html5QrcodeScanner } from "html5-qrcode";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/fetcher";

interface QRScannerProps {
  onScanSuccess?: (result: string) => void;
}

export default function QRScanner({ onScanSuccess }: QRScannerProps) {
  const scannerRef = useRef<Html5QrcodeScanner | null>(null);
  const { addToast } = useToast();
  // الكاميرا لا تُفتح عند التحميل أبداً — فقط عند ضغطة زر المستخدم (startCamera)
  const [started, setStarted] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const startCamera = async () => {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach((track) => track.stop());
      setStarted(true);
    } catch {
      // صامت في الكونسول: الرفض يُعرض نصاً للمستخدم فقط (بلا NotAllowedError مطبوع)
      setCameraError('تعذّر فتح الكاميرا — تحقق من إذن الكاميرا في المتصفح ثم حاول مجدداً');
    }
  };

  // Function to play success beep sound
  const playSuccessBeep = () => {
    try {
      const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioContextCtor();
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();
      
      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);
      
      oscillator.frequency.value = 800; // Success tone
      oscillator.type = 'sine';
      
      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2);
      
      oscillator.start(audioContext.currentTime);
      oscillator.stop(audioContext.currentTime + 0.2);
    } catch {
      // صامت: فشل الصوت لا يجب أن يظهر خطأ في الكونسول
    }
  };

  // Function to play error beep sound
  const playErrorBeep = () => {
    try {
      const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioContextCtor();
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();
      
      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);
      
      oscillator.frequency.value = 300; // Error tone (lower frequency)
      oscillator.type = 'square'; // Harsher sound for error
      
      gainNode.gain.setValueAtTime(0.2, audioContext.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.15);
      
      oscillator.start(audioContext.currentTime);
      oscillator.stop(audioContext.currentTime + 0.15);
    } catch {
      // صامت: فشل الصوت لا يجب أن يظهر خطأ في الكونسول
    }
  };

  // Function to validate if QR code is system-generated UUID
  const validateSystemQR = (decodedText: string) => {
    try {
      // Check if it's a UUID (our system format)
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      return uuidRegex.test(decodedText.trim());
    } catch {
      return false;
    }
  };

  useEffect(() => {
    // لا يُنشأ الماسح قبل ضغطة زر فتح الكاميرا (لا طلب إذن عند التحميل)
    if (!started) return;
    // Prevent multiple scanner instances
    if (scannerRef.current) return;

    const scanner = new Html5QrcodeScanner(
      "reader",
      { 
        fps: 10, 
        qrbox: { width: 250, height: 250 }
      },
      false
    );

    scanner.render(
      (decodedText: string) => {
        console.log("Scan Success:", decodedText);
        
        // Validate if this is a system-generated UUID
        if (validateSystemQR(decodedText)) {
          // Valid system UUID - look up user
          apiFetch('/api/users/lookup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uuid: decodedText.trim() })
          })
          .then(response => response.json())
          .then(user => {
            if (user.id) {
              // Valid user found - proceed with attendance
              playSuccessBeep(); // Play success sound immediately
              
              addToast({
                title: "مرحباً بك!",
                description: `أهلاً ${user.name}، جاري تسجيل الحضور...`,
                type: "success",
              });
              
              if (onScanSuccess) {
                onScanSuccess(decodedText); // Pass the UUID to parent
              }
            } else {
              // User not found
              playErrorBeep();
              addToast({
                title: "عذراً، هذا الباركود غير صالح",
                description: "لم يتم العثور على الموظف",
                type: "error",
              });
            }
          })
          .catch(error => {
            playErrorBeep();
            
            // Check if it's the specific attendance completion error
            if (error.message && error.message.includes("لقد قمت بتسجيل حضورك وانصرافك بالفعل لهذا اليوم")) {
              addToast({
                title: "لقد سجلت حضورك بالفعل!",
                description: "لقد أكملت يومك بالفعل، لا يمكن تسجيل حضور مرة أخرى",
                type: "success",
              });
            } else {
              addToast({
                title: "خطأ في تسجيل الحضور",
                description: error.message || "فشل في تسجيل الحضور، يرجى المحاولة مرة أخرى",
                type: "error",
              });
            }
          });
        } else {
          // Invalid QR code
          playErrorBeep();
          
          addToast({
            title: "عذراً، هذا الباركود غير صالح",
            description: "يرجى استخدام بطاقة الهوية الرسمية للنظام",
            type: "error",
          });
        }
      },
      () => {
        // Normal scanning errors don't need user notification
      }
    );

    scannerRef.current = scanner;

    // Cleanup function to prevent memory leaks
    return () => {
      if (scannerRef.current) {
        try {
          scannerRef.current.clear().catch(() => {
            // صامت: أخطاء الإيقاف لا تظهر في الكونسول
          });
        } catch {
          // صامت
        }
      }
    };
  }, [addToast, onScanSuccess, started]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-6">
      <div className="flex flex-col items-center">
        <h2 className="text-xl font-bold mb-4 text-slate-900 dark:text-white">
          ماسح حضور الموظفين
        </h2>
        <div className="relative">
          <div id="reader" className="w-full max-w-md border-2 border-dashed border-emerald-500 rounded-lg overflow-hidden"></div>
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-32 h-32 border-2 border-emerald-400 rounded-lg opacity-50"></div>
          </div>
        </div>
        {!started && (
          <div className="mt-4 flex flex-col items-center gap-2">
            <button
              onClick={startCamera}
              className="px-5 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
            >
              تشغيل الكاميرا للمسح
            </button>
            {cameraError && <p className="text-sm text-red-600">{cameraError}</p>}
          </div>
        )}
        <p className="mt-4 text-slate-500 dark:text-slate-400 text-sm">
          امسح بطاقة هوية الموظف الرسمية
        </p>
        <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
          <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
          <span>جاهز للمسح</span>
        </div>
      </div>
    </div>
  );
}