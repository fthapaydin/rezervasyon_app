export default function NotFound({ onGoHome }) {
  const goHome = () => (onGoHome ? onGoHome() : window.location.assign('/'));

  return (
    <main className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm text-center">
        <h1 className="text-2xl font-semibold text-gray-900">Bu sayfayı bulamadık</h1>
        <p className="mt-2 text-sm text-gray-600">Bağlantı eksik ya da değişmiş olabilir.</p>
        <button type="button" onClick={goHome} className="mt-6 h-11 px-6 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium cursor-pointer">
          Ana sayfaya dön
        </button>
      </div>
    </main>
  );
}
