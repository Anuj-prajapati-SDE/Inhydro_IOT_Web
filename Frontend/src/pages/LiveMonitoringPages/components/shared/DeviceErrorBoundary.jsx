import { Component } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

class DeviceErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error in device monitor.',
    };
  }

  componentDidCatch(error, info) {
    console.error('[LiveMonitoring] Device component error:', error, info);
  }

  componentDidUpdate(prevProps) {
    if (prevProps.deviceKey !== this.props.deviceKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6 text-center space-y-3">
          <AlertTriangle className="h-8 w-8 text-rose-400 mx-auto" />
          <h3 className="text-base font-semibold text-white">
            Failed to render {this.props.deviceName || 'this device'} monitor
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {this.state.errorMessage}
          </p>
          <button
            onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-xs font-semibold text-white transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Monitor
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default DeviceErrorBoundary;
