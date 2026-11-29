import { Outlet } from "react-router-dom";
import BrandMetadata from "./components/shared/BrandMetadata";

function RootLayout(){
    return(
        <>
        <div className="app-shell flex h-screen overflow-hidden">
            
        
        <main className="flex-1 bg-gray-100  overflow-auto">
            <BrandMetadata />
            <Outlet/>
        </main>
        </div> 
        
            
        </>
    )
}
export default RootLayout;